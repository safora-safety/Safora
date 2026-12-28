import { Request, Response, NextFunction } from "express";
import { ReportService } from "../services/reportService";
import { ReportRepository } from "../repositories/reportRepository";
import { AuthenticatedRequest } from "../middleware/auth";
import { ReportModel } from "../models/Report";
import { HazardReport } from "@safora/shared-types";
import { AppError } from "../errors/AppError";

function maskEmail(email?: string | null): string | undefined {
  if (!email) return undefined;
  const trimmed = String(email).trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) return "***";
  return `${trimmed.slice(0, 1)}***${trimmed.slice(atIdx)}`;
}

function parseFiniteFloat(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = parseFloat(String(raw));
  return Number.isFinite(n) ? n : fallback;
}

function parsePositiveIntId(raw: unknown, label = "report ID"): number {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new AppError(`Invalid ${label}`, 400);
    }
    const n = Number(trimmed);
    if (!Number.isSafeInteger(n) || n <= 0) {
      throw new AppError(`Invalid ${label}`, 400);
    }
    return n;
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return n;
}

export async function createReport(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = req.body || {};
    const isStaff =
      req.user && (req.user.role === "admin" || req.user.role === "moderator");
    const report = await ReportService.createReport({
      userId: req.user?.id || null,
      category: body.category,
      title: body.title,
      description: body.description,
      severity: body.severity,
      latitude: body.latitude,
      longitude: body.longitude,
      photo_url: body.photo_url,
      showReporterName: body.showReporterName,
      exif: body.exif
        ? {
            hasExif: Boolean(
              body.exif.hasExif ??
                (body.exif.lat !== undefined ||
                  body.exif.takenAt !== undefined),
            ),
            lat: body.exif.lat,
            lng: body.exif.lng,
            takenAt: body.exif.takenAt,
          }
        : null,
      source:
        isStaff && body.source
          ? body.source
          : req.user?.role === "admin"
            ? "admin_dispatch"
            : "community_crowdsource",
    });

    const formatted = isStaff
      ? ReportModel.toStaff(report)
      : ReportModel.toPublic(report);

    res.status(201).json({
      success: true,
      message: "Hazard report published",
      report: formatted,
    });
  } catch (err) {
    next(err);
  }
}

export async function getReports(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawLimit = parseInt(String(req.query.limit ?? "500"), 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(1000, Math.max(1, rawLimit))
      : 500;
    const rawPage = parseInt(String(req.query.page ?? "1"), 10);
    const page = Number.isFinite(rawPage) ? Math.max(1, rawPage) : 1;
    const offset = (page - 1) * limit;
    const authReq = req as AuthenticatedRequest;
    const isStaff =
      authReq.user &&
      (authReq.user.role === "admin" || authReq.user.role === "moderator");
    const statusQuery = req.query.status as string | undefined;
    // Non-staff callers may only read active hazard reports
    const status = isStaff ? statusQuery : "active";
    const category = req.query.category as string | undefined;

    const { reports, totalCount } = await ReportService.getReportsPaginated(
      limit,
      status,
      offset,
      category,
      Boolean(isStaff),
    );
    const isModerator = authReq.user?.role === "moderator";
    const formatted = isStaff
      ? reports.map((r) => {
          const staffDto = ReportModel.toStaff(r);
          if (isModerator && staffDto.reporterEmail) {
            return {
              ...staffDto,
              reporterEmail: maskEmail(staffDto.reporterEmail),
            };
          }
          return staffDto;
        })
      : reports.map(ReportModel.toPublic);

    res.status(200).json({
      success: true,
      count: formatted.length,
      reports: formatted,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit) || 1,
        hasNextPage: page * limit < totalCount,
        hasPrevPage: page > 1,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getNearbyReports(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const lat = parseFiniteFloat(req.query.lat, 30.3165);
    const lng = parseFiniteFloat(req.query.lng, 78.0322);
    const rawRadius = parseFiniteFloat(req.query.radius, 50000);
    const radiusMeters = Math.min(500000, Math.max(1, rawRadius));
    const rawLimit = parseInt(String(req.query.limit ?? "500"), 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(1000, Math.max(1, rawLimit))
      : 500;
    const showAll = req.query.all === "true" || radiusMeters >= 500000;

    let reports: HazardReport[];
    let source = "postgis_gist";

    if (showAll) {
      reports = await ReportService.getReports(limit, "active");
      source = "all_active";
    } else {
      const result = await ReportService.getNearbyReports(
        lat,
        lng,
        radiusMeters,
        limit,
      );
      reports = result.reports;
      source = result.source;
    }

    const authReq = req as AuthenticatedRequest;
    const isStaff =
      authReq.user &&
      (authReq.user.role === "admin" || authReq.user.role === "moderator");
    const isModerator = authReq.user?.role === "moderator";
    const formatted = isStaff
      ? reports.map((r) => {
          const staffDto = ReportModel.toStaff(r);
          if (isModerator && staffDto.reporterEmail) {
            return {
              ...staffDto,
              reporterEmail: maskEmail(staffDto.reporterEmail),
            };
          }
          return staffDto;
        })
      : reports.map(ReportModel.toPublic);

    res.status(200).json({
      success: true,
      source,
      center: { lat, lng },
      radiusMeters,
      count: formatted.length,
      reports: formatted,
    });
  } catch (err) {
    next(err);
  }
}

export async function getSafetyScore(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const lat = parseFiniteFloat(req.query.lat, 30.3165);
    const lng = parseFiniteFloat(req.query.lng, 78.0322);
    const rawRadius = parseFiniteFloat(req.query.radius, 1000);
    const radiusMeters = Math.min(50000, Math.max(10, rawRadius));

    const scoreData = await ReportService.calculateSafetyScore(
      lat,
      lng,
      radiusMeters,
    );

    res.status(200).json({
      success: true,
      ...scoreData,
    });
  } catch (err) {
    next(err);
  }
}

export async function confirmReport(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user?.id) {
      throw new AppError("Authentication required", 401);
    }
    const id = parsePositiveIntId(req.params.id, "report ID");
    const vote =
      req.body?.vote === "cleared"
        ? ("cleared" as const)
        : ("present" as const);
    const result = await ReportService.confirmReport(id, req.user.id, vote);
    res.status(200).json({
      success: true,
      message: result.autoResolved
        ? "Report marked as resolved by community consensus"
        : result.alreadyConfirmed
          ? "Vote already recorded"
          : "Report confirmed",
      confirmations_count: result.confirmationsCount,
      confirmationsCount: result.confirmationsCount,
      alreadyConfirmed: result.alreadyConfirmed,
      vote: result.vote,
      clearedCount: result.clearedCount,
      autoResolved: result.autoResolved,
    });
  } catch (err) {
    next(err);
  }
}

export async function moderateReport(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawId = Array.isArray(req.params.id)
      ? req.params.id[0]
      : req.params.id;
    const id = parsePositiveIntId(rawId, "report ID");
    const body = req.body || {};
    await ReportService.moderateReport(
      id,
      body.status,
      body.resolutionNotes || body.resolution_notes,
    );
    res.status(200).json({
      success: true,
      message: `Report marked as ${body.status}`,
    });
  } catch (err) {
    next(err);
  }
}

const CATEGORY_META: Record<
  string,
  { label: string; color: string; severityGuidance?: string }
> = {
  lighting: { label: "Poor Lighting", color: "#F59E0B" },
  road_hazard: { label: "Road Hazard", color: "#EF4444" },
  waterlogging: { label: "Waterlogging", color: "#06B6D4" },
  isolated_area: { label: "Isolated Area", color: "#8B5CF6" },
  traffic: { label: "Heavy Traffic", color: "#EC4899" },
  harassment: { label: "Harassment / Suspicious", color: "#E11D48" },
  landslide: { label: "Landslide / Blocked Road", color: "#92400E" },
  wildlife: { label: "Wildlife Sighting", color: "#16A34A" },
  poor_coverage: { label: "Poor Mobile Coverage", color: "#475569" },
  damaged_bridge: {
    label: "Damaged Bridge / Culvert",
    color: "#B45309",
    severityGuidance:
      "Severity 4-5 if structurally unsafe, cracked pier, washed-out approach, or impassable; 2-3 for partial railing/surface damage.",
  },
  other: { label: "Other Hazard", color: "#64748B" },
};

export async function getAnalyticsSummary(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawRange = String(req.query.timeRange || "all").toLowerCase();
    const timeRange = ["24h", "7d", "30d", "all"].includes(rawRange)
      ? rawRange
      : "all";

    const [rawCategories, rawSeverities, rawHourly, summaryStats] =
      await Promise.all([
        ReportRepository.getCategoryCounts(timeRange),
        ReportRepository.getSeverityCounts(timeRange),
        ReportRepository.getHourlyDistribution(timeRange),
        ReportRepository.getAnalyticsSummary(timeRange),
      ]);

    // Format categories
    const categoryData = rawCategories.map(
      (item: { category: string; count: number }) => {
        const meta = CATEGORY_META[item.category] || {
          label: item.category
            .replace(/_/g, " ")
            .replace(/\b\w/g, (l: string) => l.toUpperCase()),
          color: "#6366F1",
        };
        return {
          category: item.category,
          name: meta.label,
          count: item.count,
          fill: meta.color,
        };
      },
    );

    // Format severities (ensure 1 through 5 are represented)
    const severityLabels: Record<number, string> = {
      1: "Severity 1 (Minor)",
      2: "Severity 2 (Moderate)",
      3: "Severity 3 (Substantial)",
      4: "Severity 4 (Severe)",
      5: "Severity 5 (Critical)",
    };
    const severityMap = new Map(
      rawSeverities.map((s: { severity: number; count: number }) => [
        s.severity,
        s.count,
      ]),
    );
    const severityData = [1, 2, 3, 4, 5].map((level) => ({
      level: severityLabels[level] || `Level ${level}`,
      severity: level,
      reports: severityMap.get(level) || 0,
    }));

    // Format hourly trend (fill peak corridor hours 18:00 - 02:00)
    const hourlyMap = new Map(
      rawHourly.map((h: { hour: number; count: number }) => [h.hour, h.count]),
    );
    const timeSlots = [18, 19, 20, 21, 22, 23, 0, 1, 2];
    const hourlyTrend = timeSlots.map((hour) => ({
      time: `${String(hour).padStart(2, "0")}:00`,
      incidents: hourlyMap.get(hour) || 0,
    }));

    // Compute peak 2-hour risk window directly from the hourly distribution
    let peakRiskHours = "N/A";
    if (rawHourly.length > 0) {
      let bestStartHour = 0;
      let bestWindowCount = -1;
      for (let hour = 0; hour < 24; hour++) {
        const count =
          (hourlyMap.get(hour) || 0) + (hourlyMap.get((hour + 1) % 24) || 0);
        if (count > bestWindowCount) {
          bestWindowCount = count;
          bestStartHour = hour;
        }
      }
      if (bestWindowCount > 0) {
        const endHour = (bestStartHour + 2) % 24;
        peakRiskHours = `${String(bestStartHour).padStart(2, "0")}:00 - ${String(endHour).padStart(2, "0")}:00`;
      }
    }

    // Compute campus safety score (base 100 minus weighted active hazards)
    const safetyIndex = Math.max(
      20,
      Math.min(
        100,
        100 - summaryStats.activeReports * 3 - summaryStats.totalSos * 5,
      ),
    );

    res.status(200).json({
      success: true,
      timeRange,
      data: {
        categoryData,
        severityData,
        hourlyTrend,
        kpis: {
          safetyIndex: `${safetyIndex} / 100`,
          totalReports: summaryStats.totalReports,
          activeReports: summaryStats.activeReports,
          resolvedReports: summaryStats.resolvedReports,
          totalSos: summaryStats.totalSos,
          activeJourneys: summaryStats.activeJourneys,
          totalUsers: summaryStats.totalUsers,
          peakRiskHours,
          averageDispatchSla: "N/A",
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getDbscanClusters(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawEps = parseFiniteFloat(req.query.eps, 0.003);
    const eps = Math.min(0.1, Math.max(0.0001, rawEps));
    const rawMinPoints = parseInt(String(req.query.min_points ?? "2"), 10);
    const minPoints = Number.isFinite(rawMinPoints)
      ? Math.min(50, Math.max(2, rawMinPoints))
      : 2;
    const clusters = await ReportService.getDbscanClusters(eps, minPoints);
    res.status(200).json({
      success: true,
      count: clusters.length,
      clusters,
    });
  } catch (err) {
    next(err);
  }
}
