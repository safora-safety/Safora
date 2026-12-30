import { AppError } from "../errors/AppError";
import { HazardReport, SafetyScoreResponse } from "@safora/shared-types";
import { ReportRepository } from "../repositories/reportRepository";
import { ReportModel } from "../models/Report";
import { MemoryCache } from "../utils/cache";
import {
  getSeismicZoneMultiplier,
  WeatherService,
} from "./weatherService";
import { encodeGeohash } from "../utils/geohash";
import { evaluateExifSanity, ExifInfo } from "../utils/exifParser";
import { FirebaseService } from "./firebaseService";
import { SosRepository } from "../repositories/sosRepository";
import { db } from "../config/database";

// MAP-9: Per-category temporal decay half-lives in hours (null = static / until cleared)
export const CATEGORY_HALF_LIFE_HOURS: Record<string, number | null> = {
  lighting: 14 * 24, // 14 days
  road_hazard: 7 * 24, // 7 days
  waterlogging: 12, // 12 hours
  isolated_area: null, // static property of the place
  harassment: 72, // 72 hours
  landslide: null, // persists until cleared
  wildlife: 48, // 48 hours
  poor_coverage: null, // static property of the place
  damaged_bridge: null, // persists until cleared
  traffic: 6, // 6 hours
  other: 7 * 24, // 7 days
};

export function computeRecencyDecay(
  ageHours: number,
  halfLifeHours = 24,
  minFloor = 0.0,
): number {
  const safeAgeHours = Number.isFinite(ageHours) ? Math.max(0, ageHours) : 0;
  const lambda = Math.log(2) / halfLifeHours;
  const decay = Math.exp(-lambda * safeAgeHours);
  return Math.max(minFloor, decay);
}

export function computeCategoryRecencyDecay(
  category: string,
  ageHours: number,
  minFloor = 0.25,
): number {
  const halfLife = Object.prototype.hasOwnProperty.call(
    CATEGORY_HALF_LIFE_HOURS,
    category,
  )
    ? CATEGORY_HALF_LIFE_HOURS[category]
    : 168;
  if (halfLife === null) {
    return 1.0; // static / persists until cleared
  }
  return computeRecencyDecay(ageHours, halfLife, minFloor);
}

export function computeTrustScore(
  confirmedReports: number,
  disputedReports: number,
): number {
  const raw = 1.0 + 0.1 * (confirmedReports - disputedReports);
  return Math.max(0.5, Math.min(2.0, Math.round(raw * 100) / 100));
}

export function computeDistanceFalloff(
  distMeters: number,
  radiusMeters: number,
): number {
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    return 0;
  }
  return Math.max(0, 1 - distMeters / radiusMeters);
}

export function computeConfirmMultiplier(confirms: number): number {
  return 1.0 + 0.15 * Math.min(Math.max(0, confirms), 5);
}

export function computeScoreFromPenalty(totalPenalty: number): {
  safetyScore: number;
  riskLevel: "safe" | "moderate" | "high";
} {
  const safetyScore = Math.max(
    0,
    Math.min(100, Math.round(100 - totalPenalty)),
  );
  const riskLevel: "safe" | "moderate" | "high" =
    safetyScore >= 80 ? "safe" : safetyScore >= 50 ? "moderate" : "high";
  return { safetyScore, riskLevel };
}

export class ReportService {
  static async createReport(data: {
    userId?: string | number | null;
    category: string;
    title: string;
    description?: string;
    severity: number;
    latitude: number;
    longitude: number;
    photo_url?: string | null;
    source?: string | null;
    exif?: ExifInfo | null;
    showReporterName?: boolean;
  }): Promise<HazardReport> {
    const parsedSeverity = Math.min(5, Math.max(1, data.severity || 3));
    const showReporterName =
      data.category === "harassment" ? false : Boolean(data.showReporterName);

    // MAP-9e: Non-blocking photo EXIF sanity check (flags suspicious GPS/age, never rejects)
    const exifSanity = data.exif
      ? evaluateExifSanity(data.exif, data.latitude, data.longitude)
      : { flagged: false, warning: null, distanceKm: null, ageDays: null };
    const exifMetadata =
      data.exif && data.exif.hasExif
        ? {
            ...data.exif,
            warning: exifSanity.warning,
            distanceKm: exifSanity.distanceKm,
            ageDays: exifSanity.ageDays,
          }
        : null;

    // MAP-9d: Atomic duplicate lookup & insert (advisory lock prevents concurrent double-root inserts)
    const { report: row, duplicateParent } =
      await ReportRepository.createWithDuplicateCheck(
        {
          userId: data.userId,
          category: data.category,
          title: data.title.trim(),
          description: data.description || "",
          severity: parsedSeverity,
          latitude: data.latitude,
          longitude: data.longitude,
          photoUrl: data.photo_url || null,
          source: data.source || null,
          exifFlagged: exifSanity.flagged,
          exifMetadata,
          showReporterName,
        },
        30,
        2,
      );

    if (
      duplicateParent &&
      data.userId != null &&
      duplicateParent.user_id != null &&
      String(data.userId) !== String(duplicateParent.user_id)
    ) {
      await ReportRepository.confirmReport(
        duplicateParent.id,
        data.userId,
        "present",
      ).catch((err) =>
        console.warn("[Report] Failed confirming duplicate parent:", err),
      );
      ReportRepository.recomputeUserTrustScore(duplicateParent.user_id).catch(
        (err) => console.warn("[Report] Trust score recompute failed:", err),
      );
    }

    // Invalidate cached reports across spatial grids
    MemoryCache.invalidatePattern("reports_");

    // MAP-8: Non-blocking geohash topic push for high-severity (>= 4) new reports
    if (parsedSeverity >= 4 && !duplicateParent) {
      const hash = encodeGeohash(data.latitude, data.longitude, 5);
      if (hash) {
        FirebaseService.sendTopicAlert(`hazard_${hash}`, {
          title: `High-Severity Hazard Nearby`,
          body: `${data.title.trim()} (${data.category.replace(/_/g, " ")})`,
          data: {
            type: "HAZARD_ALERT",
            reportId: String(row.id),
            category: data.category,
            severity: String(parsedSeverity),
            geohash: hash,
          },
          priority: "high",
        }).catch(() => {});
      }
    }

    return ReportModel.fromRow(row);
  }

  static async getReportsPaginated(
    limit = 500,
    status?: string,
    offset = 0,
    category?: string,
    includeDuplicates = false,
  ): Promise<{ reports: HazardReport[]; totalCount: number }> {
    const boundedLimit = Math.min(1000, Math.max(1, limit));
    const [rows, totalCount] = await Promise.all([
      ReportRepository.findAll(
        boundedLimit,
        status,
        offset,
        category,
        includeDuplicates,
      ),
      ReportRepository.countAll(status, category, includeDuplicates),
    ]);
    const reports = rows.map((r) => ReportModel.fromRow(r));
    return { reports, totalCount };
  }

  static async getReports(
    limit = 500,
    status?: string,
    offset = 0,
    category?: string,
  ): Promise<HazardReport[]> {
    const { reports } = await this.getReportsPaginated(
      limit,
      status,
      offset,
      category,
    );
    return reports;
  }

  static async getNearbyReports(
    lat: number,
    lng: number,
    radiusMeters = 50000,
    limit = 500,
  ): Promise<{ reports: HazardReport[]; source: string }> {
    const cacheKey = `reports_nearby_${lat.toFixed(3)}_${lng.toFixed(3)}_${radiusMeters}_${limit}`;
    const cached = MemoryCache.get<{ reports: HazardReport[]; source: string }>(
      cacheKey,
    );
    if (cached) return cached;

    const rows = await ReportRepository.findNearby(
      lat,
      lng,
      radiusMeters,
      limit,
    );
    const reports = rows.map((r) => ReportModel.fromRow(r));
    const result = { reports, source: "postgis_gist" };
    MemoryCache.set(cacheKey, result, 20);
    return result;
  }

  static async getDbscanClusters(
    epsDegrees = 0.003,
    minPoints = 2,
  ): Promise<any[]> {
    const safeEps = Math.min(
      0.05,
      Math.max(0.0005, Math.round(epsDegrees * 10000) / 10000),
    );
    const safeMin = Math.min(20, Math.max(2, Math.round(minPoints)));
    const cacheKey = `reports_dbscan_${safeEps}_${safeMin}`;
    const cached = MemoryCache.get<any[]>(cacheKey);
    if (cached) return cached;

    const clusters = await ReportRepository.findDbscanClusters(
      safeEps,
      safeMin,
    );
    MemoryCache.set(cacheKey, clusters, 30);
    return clusters;
  }

  static async calculateSafetyScore(
    lat: number,
    lng: number,
    radiusMeters = 1000,
  ): Promise<SafetyScoreResponse> {
    const boundedRadius = Math.min(10000, Math.max(100, Math.round(radiusMeters)));
    const cacheKey = `reports_score_${lat.toFixed(3)}_${lng.toFixed(3)}_${boundedRadius}`;
    const cached = MemoryCache.get<SafetyScoreResponse>(cacheKey);
    if (cached) return cached;

    const rows = await ReportRepository.findNearby(lat, lng, boundedRadius, 500);

    // WX-1: Cache-only weather lookup (only queried when waterlogging hazards exist nearby)
    const hasWaterlogging = rows.some((r) => r.category === "waterlogging");
    const waterloggingMultiplier = hasWaterlogging
      ? await WeatherService.getCachedWaterloggingMultiplier(lat, lng).catch(
          () => 1.0,
        )
      : 1.0;

    let totalPenalty = 0;
    let highSeverityCount = 0;
    let nearestMeters = Infinity;

    for (const row of rows) {
      const report = ReportModel.fromRow(row);
      if (report.severity >= 4) highSeverityCount++;
      if (
        report.distanceMeters !== undefined &&
        report.distanceMeters < nearestMeters
      ) {
        nearestMeters = report.distanceMeters;
      }

      const severityWeights: Record<number, number> = {
        1: 1.0,
        2: 1.5,
        3: 2.5,
        4: 4.0,
        5: 6.0,
      };
      const S = severityWeights[report.severity] || 2.0;

      const dist = report.distanceMeters || 0;
      const D = computeDistanceFalloff(dist, boundedRadius);

      const rawAgeHours = report.createdAt
        ? (Date.now() - new Date(report.createdAt).getTime()) / (1000 * 60 * 60)
        : 1;
      const ageHours = Number.isFinite(rawAgeHours)
        ? Math.max(0, rawAgeHours)
        : 0;
      const T = computeCategoryRecencyDecay(report.category, ageHours, 0.25);

      const confirms = report.confirmationsCount || 0;
      const C = computeConfirmMultiplier(confirms);

      const rawTrust = Number(row.reporter_trust_score ?? 1.0);
      const trust = Number.isFinite(rawTrust)
        ? Math.max(0.5, Math.min(2.0, rawTrust))
        : 1.0;

      // WX-3: Static BIS Seismic Zone IV/V multiplier for landslide, road_hazard & damaged_bridge reports
      const seismicMultiplier = getSeismicZoneMultiplier(
        report.latitude ?? lat,
        report.longitude ?? lng,
        report.category,
      );

      // WX-1: Cached live rain/thunderstorm multiplier for waterlogging reports
      const weatherMultiplier =
        report.category === "waterlogging" ? waterloggingMultiplier : 1.0;

      totalPenalty +=
        S * D * T * C * trust * seismicMultiplier * weatherMultiplier * 5;
    }

    const { safetyScore, riskLevel } = computeScoreFromPenalty(totalPenalty);

    const response: SafetyScoreResponse = {
      latitude: lat,
      longitude: lng,
      safetyScore,
      riskLevel,
      factors: {
        totalHazardsNearby: rows.length,
        highSeverityCount,
        nearestHazardMeters:
          nearestMeters === Infinity ? undefined : nearestMeters,
      },
    };
    MemoryCache.set(cacheKey, response, 20);
    return response;
  }

  static async confirmReport(
    reportId: string | number,
    userId: string | number,
    vote: "present" | "cleared" = "present",
  ): Promise<{
    confirmationsCount: number;
    alreadyConfirmed: boolean;
    vote: "present" | "cleared";
    clearedCount: number;
    autoResolved: boolean;
    report: HazardReport;
  }> {
    const result = await ReportRepository.confirmReport(reportId, userId, vote);
    if (!result) {
      throw new AppError("Hazard report not found", 404);
    }
    if (result.report.user_id != null) {
      ReportRepository.recomputeUserTrustScore(result.report.user_id).catch(
        (err) => console.warn("[Report] Trust score recompute failed:", err),
      );
    }
    MemoryCache.invalidatePattern("reports_");
    return {
      confirmationsCount: Number(result.report.confirmations_count || 0),
      alreadyConfirmed: result.alreadyConfirmed,
      vote: result.vote,
      clearedCount: result.clearedCount,
      autoResolved: result.autoResolved,
      report: ReportModel.fromRow(result.report),
    };
  }

  static async moderateReport(
    reportId: string | number,
    status: string,
    resolutionNotes?: string,
  ): Promise<void> {
    const allowed = ["active", "resolved", "duplicate", "fake"];
    if (!allowed.includes(status)) {
      throw new AppError("Invalid moderation status", 400);
    }

    const existing = await ReportRepository.findById(reportId);
    const updated = await ReportRepository.updateStatus(
      reportId,
      status,
      resolutionNotes,
    );
    if (!updated) {
      throw new AppError("Hazard report not found", 404);
    }
    if (existing?.user_id != null) {
      ReportRepository.recomputeUserTrustScore(existing.user_id).catch(
        (err) => console.warn("[Report] Trust score recompute failed:", err),
      );

      // Notify citizen reporter when staff changes report status (best-effort)
      if (status !== existing.status && ["resolved", "duplicate", "fake", "active"].includes(status)) {
        const titleMap: Record<string, string> = {
          resolved: "Hazard Report Resolved",
          duplicate: "Hazard Report Marked Duplicate",
          fake: "Hazard Report Dismissed",
          active: "Hazard Report Reopened",
        };
        const labelMap: Record<string, string> = {
          resolved: "resolved",
          duplicate: "marked as a duplicate",
          fake: "dismissed after review",
          active: "reopened on the map",
        };
        const cleanNote = resolutionNotes?.trim()
          ? ` Note: ${resolutionNotes.trim().slice(0, 140)}${resolutionNotes.trim().length > 140 ? "…" : ""}`
          : "";
        const title = titleMap[status] || "Hazard Report Updated";
        const body = `Your report "${existing.title || "Hazard report"}" was ${labelMap[status] || status}.${cleanNote}`;

        SosRepository.createNotification({
          userId: existing.user_id,
          senderId: null,
          senderName: "Safora Safety Team",
          type: "hazard_update",
          title,
          body,
          latitude: existing.latitude != null ? Number(existing.latitude) : null,
          longitude: existing.longitude != null ? Number(existing.longitude) : null,
          isTest: false,
        }).catch(() => {});

        db.query(
          `SELECT fcm_token FROM users WHERE id = $1 AND fcm_token IS NOT NULL LIMIT 1;`,
          [existing.user_id],
        )
          .then((tokRes: any) => {
            const token = tokRes.rows?.[0]?.fcm_token;
            if (!token) return;
            return FirebaseService.sendSafetyAlert([token], {
              title,
              body,
              data: {
                type: "HAZARD_UPDATE",
                reportId: String(reportId),
                status,
              },
              color:
                status === "resolved"
                  ? "#10B981"
                  : status === "fake"
                    ? "#EF4444"
                    : "#F59E0B",
            });
          })
          .catch(() => {});
      }
    }
    MemoryCache.invalidatePattern("reports_");
  }
}
