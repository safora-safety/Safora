import { AppError } from "../errors/AppError";
import { Journey } from "@safora/shared-types";
import { JourneyRepository } from "../repositories/journeyRepository";
import { JourneyModel } from "../models/Journey";
import { UserRepository } from "../repositories/userRepository";
import { SosRepository } from "../repositories/sosRepository";
import { WatchdogService } from "./watchdogService";
import { FirebaseService } from "./firebaseService";
import { EscalationService } from "./escalationService";
import { db } from "../config/database";
import {
  broadcastJourneyLocation,
  broadcastJourneyStarted,
  broadcastJourneyEnded,
  broadcastSosStatus,
} from "../sockets/journeySocket";

// Default corridor deviation sensitivity is 150m (matches Cockpit HUD '150m SAFE CORRIDOR ACTIVE')
let dynamicCorridorThresholdMeters =
  Number(process.env.CORRIDOR_THRESHOLD_METERS) || 150;

// In-memory deviation snooze map: journeyId -> snoozeUntilTimestamp (ms)
const journeyDeviationSnooze = new Map<number, number>();

/**
 * Compute metric distance from point P to line segment AB using Equirectangular projection
 */
export function distanceToSegmentMeters(
  lat: number,
  lng: number,
  latA: number,
  lngA: number,
  latB: number,
  lngB: number,
): number {
  const avgLat = ((latA + latB + lat) / 3) * (Math.PI / 180);
  const kx = Math.cos(avgLat) * 111320;
  const ky = 110540;

  const px = lng * kx;
  const py = lat * ky;
  const ax = lngA * kx;
  const ay = latA * ky;
  const bx = lngB * kx;
  const by = latB * ky;

  const dx = bx - ax;
  const dy = by - ay;
  const segLenSq = dx * dx + dy * dy;

  if (segLenSq === 0) {
    const ddx = px - ax;
    const ddy = py - ay;
    return Math.sqrt(ddx * ddx + ddy * ddy);
  }

  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / segLenSq),
  );
  const projX = ax + t * dx;
  const projY = ay + t * dy;

  const ddx = px - projX;
  const ddy = py - projY;
  return Math.sqrt(ddx * ddx + ddy * ddy);
}

export class JourneyService {
  static async startJourney(data: {
    userId: string | number;
    origin: { latitude: number; longitude: number };
    destination?: { latitude: number; longitude: number } | null;
    plannedRoute?: [number, number][];
    expectedDurationMinutes?: number;
    trustedContactIds?: (string | number)[];
    type?: "safe_walk" | "walk_with_me";
    mode?: "walk" | "bicycle" | "bike" | "scooter" | "car";
  }): Promise<Journey> {
    const journeyType: "safe_walk" | "walk_with_me" =
      data.type === "walk_with_me" ? "walk_with_me" : "safe_walk";
    const journeyMode: "walk" | "bicycle" | "bike" | "scooter" | "car" =
      data.mode === "bicycle" ||
      data.mode === "bike" ||
      data.mode === "scooter" ||
      data.mode === "car"
        ? data.mode
        : "walk";
    const effectiveDestination =
      data.destination ||
      (journeyType === "walk_with_me" ? data.origin : null);
    if (!effectiveDestination) {
      throw new AppError("Destination is required for Safe Walk sessions", 400);
    }

    // Always resolve caller's accepted, verified-email guardians to prevent push-bombing or alert interception
    const acceptedGuardians = await SosRepository.findAcceptedGuardiansForSos(
      data.userId,
    );
    const acceptedGuardianIdSet = new Set<number>(
      acceptedGuardians
        .map((g: any) => Number(g.id))
        .filter((id: number) => Number.isSafeInteger(id) && id > 0),
    );

    let guardianUserIds: number[] = [];
    let trustedContactIdsToStore: number[] | null = [];
    if (data.trustedContactIds === undefined) {
      // Legacy / omitted field: snapshot currently accepted guardians (never store NULL so future guardians don't retroactively gain access)
      guardianUserIds = Array.from(acceptedGuardianIdSet);
      trustedContactIdsToStore = guardianUserIds;
    } else if (
      Array.isArray(data.trustedContactIds) &&
      data.trustedContactIds.length === 0
    ) {
      // Explicit empty allowlist: store '{}' (NOT NULL) and notify 0 guardians
      guardianUserIds = [];
      trustedContactIdsToStore = [];
    } else {
      const requestedIds = Array.from(
        new Set(data.trustedContactIds.map((id) => Number(id))),
      );
      for (const reqId of requestedIds) {
        if (
          !Number.isSafeInteger(reqId) ||
          reqId <= 0 ||
          !acceptedGuardianIdSet.has(reqId)
        ) {
          throw new AppError(
            "All trusted_contact_ids must belong to your accepted Safora guardians",
            403,
          );
        }
      }
      guardianUserIds = requestedIds;
      trustedContactIdsToStore = requestedIds;
    }

    const row = await JourneyRepository.create({
      userId: data.userId,
      origin: data.origin,
      destination: effectiveDestination,
      plannedRoute: data.plannedRoute,
      expectedDurationMinutes: data.expectedDurationMinutes || 30,
      trustedContactIds: trustedContactIdsToStore,
      type: journeyType,
      mode: journeyMode,
    });

    WatchdogService.registerJourney(Number(row.id), {
      type: journeyType,
      expectedArrivalAt: row.expected_arrival_at,
    });

    const walker = await UserRepository.findById(data.userId);
    broadcastJourneyStarted({
      journeyId: Number(row.id),
      userId: data.userId,
      walkerName: walker?.name || "Companion Walker",
      origin: data.origin,
      destination: effectiveDestination,
      plannedRoute: data.plannedRoute,
      guardianUserIds,
    });

    // Dispatch background FCM push to all guardian devices (Device B wake-up)
    if (process.env.NODE_ENV !== "test" && !process.env.JEST_WORKER_ID) {
      JourneyService.resolveGuardianFcmTokens(data.userId, guardianUserIds)
        .then((tokens) => {
          if (tokens.length > 0) {
            FirebaseService.sendSafeWalkStartedAlert(tokens, {
              journeyId: Number(row.id),
              userName: walker?.name || "Companion Walker",
              destinationName: undefined,
            }).catch(() => {});
          }
        })
        .catch(() => {});
    }

    return JourneyModel.fromRow(row);
  }

  static getCorridorThreshold(): number {
    return dynamicCorridorThresholdMeters;
  }

  static getCorridorThresholdForMode(mode?: string | null): number {
    const base = dynamicCorridorThresholdMeters;
    if (mode === "bicycle") return Math.max(base, 250);
    if (mode === "bike" || mode === "scooter" || mode === "car") {
      return Math.max(base, 350);
    }
    return base;
  }

  static setCorridorThreshold(meters: number): number {
    if (meters >= 20 && meters <= 1000) {
      dynamicCorridorThresholdMeters = meters;
    }
    return dynamicCorridorThresholdMeters;
  }

  static clearDeviationSnooze(journeyId: string | number): void {
    journeyDeviationSnooze.delete(Number(journeyId));
  }

  static async resolveGuardianFcmTokens(
    userId: string | number,
    guardianUserIds?: (string | number)[] | null,
  ): Promise<string[]> {
    if (process.env.NODE_ENV === "test" || process.env.JEST_WORKER_ID) {
      return [];
    }
    const tokens: string[] = [];
    try {
      if (Array.isArray(guardianUserIds) && guardianUserIds.length === 0) {
        return [];
      }

      const acceptedGuardians =
        await SosRepository.findAcceptedGuardiansForSos(userId);
      const allowlist = Array.isArray(guardianUserIds)
        ? new Set(guardianUserIds.map((id) => String(id)))
        : null;

      for (const g of acceptedGuardians) {
        if (allowlist && !allowlist.has(String(g.id))) continue;
        if (g.fcm_token && !tokens.includes(g.fcm_token)) {
          tokens.push(g.fcm_token);
        }
      }
    } catch (err) {
      console.warn(
        "[JourneyService] Error resolving guardian FCM tokens:",
        err,
      );
    }
    return tokens;
  }

  static async updateLocation(
    journeyId: string | number,
    coords: { latitude: number; longitude: number },
    options?: {
      speed?: number | null;
      battery?: number | null;
      userId?: string | number;
      userRole?: string;
    },
  ): Promise<{
    status: "active" | "deviated";
    isDeviated: boolean;
    onRoute: boolean;
    deviationMeters: number;
    distanceToDestinationMeters: number;
  }> {
    const row = await JourneyRepository.findById(journeyId);
    if (!row || (row.status !== "active" && row.status !== "deviated")) {
      throw new AppError("Active journey not found", 404);
    }

    const userId = options?.userId;
    const userRole = options?.userRole;

    if (
      userId !== undefined &&
      String(row.user_id) !== String(userId) &&
      userRole !== "admin" &&
      userRole !== "moderator"
    ) {
      throw new AppError("Forbidden: You do not own this journey", 403);
    }

    const jId = Number(journeyId);

    // Update last known location & timestamp (guard against concurrent journey completion/cancellation)
    const locationUpdated = await JourneyRepository.updateLastLocation(
      jId,
      coords.latitude,
      coords.longitude,
    );
    if (!locationUpdated) {
      throw new AppError("Active journey not found", 404);
    }

    // Persist live breadcrumb record with optional telemetry after confirming journey is still active
    // Future optimization: order breadcrumbs by recorded_at timestamp
    await JourneyRepository.insertBreadcrumb(
      jId,
      coords.latitude,
      coords.longitude,
      options?.speed,
      options?.battery,
    );
    WatchdogService.updateLocation(jId, coords.latitude, coords.longitude);

    // Haversine distance to destination
    const R = 6371e3;
    const phi1 = (coords.latitude * Math.PI) / 180;
    const phi2 = (row.dest_lat * Math.PI) / 180;
    const deltaPhi = ((row.dest_lat - coords.latitude) * Math.PI) / 180;
    const deltaLambda = ((row.dest_lng - coords.longitude) * Math.PI) / 180;

    const a = Math.min(
      1,
      Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
        Math.cos(phi1) *
          Math.cos(phi2) *
          Math.sin(deltaLambda / 2) *
          Math.sin(deltaLambda / 2),
    );
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    const distToDest = Math.round(R * c);

    // Haversine distance from origin (for departure grace zone)
    let distFromOrigin = Infinity;
    if (row.origin_lat != null && row.origin_lng != null) {
      const origPhi1 = (coords.latitude * Math.PI) / 180;
      const origPhi2 = (Number(row.origin_lat) * Math.PI) / 180;
      const origDeltaPhi =
        ((Number(row.origin_lat) - coords.latitude) * Math.PI) / 180;
      const origDeltaLambda =
        ((Number(row.origin_lng) - coords.longitude) * Math.PI) / 180;
      const origA = Math.min(
        1,
        Math.sin(origDeltaPhi / 2) * Math.sin(origDeltaPhi / 2) +
          Math.cos(origPhi1) *
            Math.cos(origPhi2) *
            Math.sin(origDeltaLambda / 2) *
            Math.sin(origDeltaLambda / 2),
      );
      const origC =
        2 * Math.atan2(Math.sqrt(origA), Math.sqrt(Math.max(0, 1 - origA)));
      distFromOrigin = Math.round(R * origC);
    }

    // Compute minimum perpendicular distance to the safe corridor (mode-aware tolerance)
    const CORRIDOR_THRESHOLD_METERS =
      JourneyService.getCorridorThresholdForMode(row.mode);
    let minDistanceToCorridor = Infinity;

    const routePoints: Array<[number, number]> = [];
    if (row.planned_route && Array.isArray(row.planned_route)) {
      for (const pt of row.planned_route) {
        if (Array.isArray(pt) && pt.length >= 2) {
          const lat = Number(pt[0]);
          const lng = Number(pt[1]);
          if (!isNaN(lat) && !isNaN(lng)) {
            routePoints.push([lat, lng]);
          }
        } else if (pt && typeof pt === "object") {
          const lat = Number(pt.latitude ?? pt.lat);
          const lng = Number(pt.longitude ?? pt.lng);
          if (!isNaN(lat) && !isNaN(lng)) {
            routePoints.push([lat, lng]);
          }
        }
      }
    }

    if (routePoints.length >= 2) {
      for (let i = 0; i < routePoints.length - 1; i++) {
        const d = distanceToSegmentMeters(
          coords.latitude,
          coords.longitude,
          routePoints[i][0],
          routePoints[i][1],
          routePoints[i + 1][0],
          routePoints[i + 1][1],
        );
        if (d < minDistanceToCorridor) {
          minDistanceToCorridor = d;
        }
      }
    } else if (row.dest_lat != null && row.dest_lng != null) {
      // Direct origin-to-destination corridor line
      minDistanceToCorridor = distanceToSegmentMeters(
        coords.latitude,
        coords.longitude,
        Number(row.origin_lat),
        Number(row.origin_lng),
        Number(row.dest_lat),
        Number(row.dest_lng),
      );
    } else {
      // Edge case: No planned route or destination set — treat as on-route (architecture.md §7)
      minDistanceToCorridor = 0;
    }

    // 1. Departure buffer (150m from origin) & Arrival buffer (80m from destination)
    if (distFromOrigin <= 150 || distToDest <= 80) {
      minDistanceToCorridor = 0;
    }

    // 2. Check if deviation alerts are snoozed by user confirmation or walk_with_me (TRK-12)
    const snoozedUntil = journeyDeviationSnooze.get(jId) || 0;
    const isSnoozed = Date.now() < snoozedUntil;
    const isWalkWithMe = row.type === "walk_with_me";

    let deviationMeters = Math.round(minDistanceToCorridor);
    let isDeviated =
      !isWalkWithMe && !isSnoozed && deviationMeters > CORRIDOR_THRESHOLD_METERS;
    if (isSnoozed || isWalkWithMe) {
      deviationMeters = 0;
      isDeviated = false;
    }
    const status: "active" | "deviated" = isDeviated ? "deviated" : "active";

    // Fetch walker name for guardian live view
    const walker = await UserRepository.findById(row.user_id);

    // Synchronize status and watchdog deviation state
    if (isDeviated) {
      if (row.status === "active") {
        await JourneyRepository.setStatus(jId, "deviated");
      }
      if (!row.deviated_at) {
        const now = new Date();
        const didSetDeviated = await JourneyRepository.setDeviatedAt(jId, now);

        // Only mutate Watchdog & dispatch FCM push if DB atomically transitioned deviated_at on an active row
        if (didSetDeviated) {
          WatchdogService.setDeviated(jId, now);
          if (process.env.NODE_ENV !== "test" && !process.env.JEST_WORKER_ID) {
            JourneyService.resolveGuardianFcmTokens(
              row.user_id,
              row.trusted_contact_ids,
            )
              .then((tokens) => {
                if (tokens.length > 0) {
                  FirebaseService.sendSafeWalkDeviationAlert(tokens, {
                    journeyId: jId,
                    userName: walker?.name || "Companion Walker",
                    deviationMeters,
                    latitude: coords.latitude,
                    longitude: coords.longitude,
                  }).catch(() => {});
                }
              })
              .catch(() => {});
          }
        }
      }
    } else {
      if (row.status === "deviated") {
        await JourneyRepository.setStatus(jId, "active");
      }
      if (row.deviated_at) {
        await JourneyRepository.clearDeviatedAt(jId);
        WatchdogService.clearDeviated(jId);
      }
    }

    // Emit realtime socket event
    broadcastJourneyLocation({
      journeyId: jId,
      userId: row.user_id,
      walkerName: walker?.name || "Companion Walker",
      latitude: coords.latitude,
      longitude: coords.longitude,
      speed: options?.speed,
      battery: options?.battery,
      deviated: isDeviated,
      guardianUserIds: row.trusted_contact_ids,
    });

    return {
      status,
      isDeviated,
      onRoute: !isDeviated,
      deviationMeters,
      distanceToDestinationMeters: distToDest,
    };
  }

  static async completeJourney(
    journeyId: string | number,
    userId?: string | number,
    userRole?: string,
  ): Promise<void> {
    const row = await JourneyRepository.findById(journeyId);
    if (!row) {
      throw new AppError("Journey not found", 404);
    }

    if (
      userId !== undefined &&
      String(row.user_id) !== String(userId) &&
      userRole !== "admin" &&
      userRole !== "moderator"
    ) {
      throw new AppError("Forbidden: You do not own this journey", 403);
    }

    const updated = await JourneyRepository.updateStatus(
      journeyId,
      row.user_id,
      "completed",
      true,
    );
    if (!updated) {
      throw new AppError("Journey is already ended", 409);
    }

    journeyDeviationSnooze.delete(Number(journeyId));
    WatchdogService.unregisterJourney(Number(journeyId));
    await JourneyService.resolveLinkedWatchdogSos(
      Number(journeyId),
      "The walker completed their Safe Walk safely.",
    );
    await db
      .query(
        `UPDATE threads SET closed_at = COALESCE(closed_at, NOW() + INTERVAL '24 hours') WHERE kind = 'journey' AND ref_id = $1;`,
        [Number(journeyId)],
      )
      .catch(() => {});

    broadcastJourneyEnded({
      journeyId,
      userId: row.user_id,
      status: "completed",
      guardianUserIds: row.trusted_contact_ids,
    });

    // Dispatch background FCM push to all guardian devices (Safe Arrival Confirmed)
    if (process.env.NODE_ENV !== "test" && !process.env.JEST_WORKER_ID) {
      UserRepository.findById(row.user_id)
        .then((walker) => {
          JourneyService.resolveGuardianFcmTokens(
            row.user_id,
            row.trusted_contact_ids,
          )
            .then((tokens) => {
              if (tokens.length > 0) {
                FirebaseService.sendSafeWalkArrivalAlert(tokens, {
                  journeyId,
                  userName: walker?.name || "Companion Walker",
                }).catch(() => {});
              }
            })
            .catch(() => {});
        })
        .catch(() => {});
    }
  }

  static async cancelJourney(
    journeyId: string | number,
    userId?: string | number,
    userRole?: string,
  ): Promise<void> {
    const row = await JourneyRepository.findById(journeyId);
    if (!row) {
      throw new AppError("Journey not found", 404);
    }

    if (
      userId !== undefined &&
      String(row.user_id) !== String(userId) &&
      userRole !== "admin" &&
      userRole !== "moderator"
    ) {
      throw new AppError("Forbidden: You do not own this journey", 403);
    }

    const updated = await JourneyRepository.updateStatus(
      journeyId,
      row.user_id,
      "cancelled",
      true,
    );
    if (!updated) {
      throw new AppError("Journey is already ended", 409);
    }

    journeyDeviationSnooze.delete(Number(journeyId));
    WatchdogService.unregisterJourney(Number(journeyId));
    await JourneyService.resolveLinkedWatchdogSos(
      Number(journeyId),
      "The walker cancelled their Safe Walk.",
    );
    await db
      .query(
        `UPDATE threads SET closed_at = COALESCE(closed_at, NOW() + INTERVAL '24 hours') WHERE kind = 'journey' AND ref_id = $1;`,
        [Number(journeyId)],
      )
      .catch(() => {});

    broadcastJourneyEnded({
      journeyId,
      userId: row.user_id,
      status: "cancelled",
      guardianUserIds: row.trusted_contact_ids,
    });

    // Dispatch background FCM push to all guardian devices (Safe Walk Ended)
    if (process.env.NODE_ENV !== "test" && !process.env.JEST_WORKER_ID) {
      UserRepository.findById(row.user_id)
        .then((walker) => {
          JourneyService.resolveGuardianFcmTokens(
            row.user_id,
            row.trusted_contact_ids,
          )
            .then((tokens) => {
              if (tokens.length > 0) {
                FirebaseService.sendSafeWalkCancelledAlert(tokens, {
                  journeyId,
                  userName: walker?.name || "Companion Walker",
                }).catch(() => {});
              }
            })
            .catch(() => {});
        })
        .catch(() => {});
    }
  }

  static async resolveLinkedWatchdogSos(
    journeyId: number,
    reason: string,
  ): Promise<void> {
    const linkedSos = await db
      .query(
        `UPDATE sos_alerts
         SET status = 'resolved',
             resolved_at = COALESCE(resolved_at, NOW())
         WHERE journey_id = $1
           AND source = 'watchdog'
           AND status <> 'resolved'
         RETURNING id, user_id, is_test;`,
        [journeyId],
      )
      .catch(() => ({ rows: [] as any[] }));

    for (const s of linkedSos.rows) {
      EscalationService.clearActiveLadder(Number(s.id));
      broadcastSosStatus({
        alertId: s.id,
        userId: s.user_id,
        status: "resolved",
        isTest: Boolean(s.is_test),
      });
      await EscalationService.sendAllClear({
        sosId: Number(s.id),
        reason,
      }).catch(() => {});
    }
  }

  static async confirmSafe(
    journeyId: string | number,
    userId?: string | number,
    userRole?: string,
  ): Promise<{ confirmed: boolean; deviatedAt: null }> {
    const row = await JourneyRepository.findById(journeyId);
    if (!row) {
      throw new AppError("Journey not found", 404);
    }

    if (
      userId !== undefined &&
      String(row.user_id) !== String(userId) &&
      userRole !== "admin" &&
      userRole !== "moderator"
    ) {
      throw new AppError("Forbidden: You do not own this journey", 403);
    }

    if (row.status === "completed" || row.status === "cancelled") {
      throw new AppError("Journey is already ended", 409);
    }

    const jId = Number(journeyId);
    // Snooze corridor deviation alerts for 3 minutes upon confirming safe
    journeyDeviationSnooze.set(jId, Date.now() + 3 * 60 * 1000);
    await JourneyRepository.clearDeviatedAt(jId);
    if (row.status === "deviated") {
      await JourneyRepository.setStatus(jId, "active");
    }
    WatchdogService.clearDeviated(jId);

    // Broadcast cleared deviation flag so guardians and staff clear warnings immediately
    const lat =
      row.last_lat != null ? Number(row.last_lat) : Number(row.origin_lat);
    const lng =
      row.last_lng != null ? Number(row.last_lng) : Number(row.origin_lng);
    broadcastJourneyLocation({
      journeyId: jId,
      userId: row.user_id,
      latitude: Number.isFinite(lat) ? lat : 0,
      longitude: Number.isFinite(lng) ? lng : 0,
      deviated: false,
      guardianUserIds: row.trusted_contact_ids,
    });

    // TRK-4: If this journey had a watchdog SOS alert, resolve it and send idempotent all-clear
    await JourneyService.resolveLinkedWatchdogSos(
      jId,
      "The walker confirmed they are safe.",
    );

    return {
      confirmed: true,
      deviatedAt: null,
    };
  }

  static async extendJourney(
    journeyId: string | number,
    userId: string | number,
    userRole: string | undefined,
    minutes = 15,
  ): Promise<Journey> {
    const row = await JourneyRepository.findById(journeyId);
    if (!row) {
      throw new AppError("Journey not found", 404);
    }
    if (
      String(row.user_id) !== String(userId) &&
      userRole !== "admin" &&
      userRole !== "moderator"
    ) {
      throw new AppError("Forbidden: You do not own this journey", 403);
    }
    if (row.escalated_at) {
      throw new AppError("Journey has already been escalated", 409);
    }
    const maxExtend = row.type === "walk_with_me" ? 30 : 120;
    const safeMinutes = Math.min(maxExtend, Math.max(5, Math.round(minutes)));
    const updated = await JourneyRepository.extendExpectedArrival(
      Number(journeyId),
      safeMinutes,
    );
    if (!updated) {
      throw new AppError("Journey is not active or already escalated", 409);
    }
    if (updated.expected_arrival_at) {
      WatchdogService.updateExpectedArrival(
        Number(journeyId),
        updated.expected_arrival_at,
      );
    }
    return JourneyModel.fromRow(updated);
  }

  /**
   * TRK-10: Battery dead-man's switch warning.
   * Distinct from full SOS: no audio, no ladder, single message to primary tier only.
   */
  static async recordBatteryWarning(
    journeyId: string | number,
    userId: string | number,
    userRole: string | undefined,
    data: {
      batteryLevel: number;
      cancelled?: boolean;
      latitude?: number;
      longitude?: number;
    },
  ): Promise<{
    recorded: boolean;
    sent: boolean;
    cancelled: boolean;
    primaryNotified: number;
  }> {
    const row = await JourneyRepository.findById(journeyId);
    if (!row || (row.status !== "active" && row.status !== "deviated")) {
      throw new AppError("Active journey not found", 404);
    }
    if (
      String(row.user_id) !== String(userId) &&
      userRole !== "admin" &&
      userRole !== "moderator"
    ) {
      throw new AppError("Forbidden: You do not own this journey", 403);
    }

    const jId = Number(journeyId);
    const level = Math.min(100, Math.max(0, Math.round(data.batteryLevel)));
    const isCancelled = Boolean(data.cancelled);

    // Atomic single-statement upsert prevents race between cancelled:true and cancelled:false
    const upsertRes = await db.query(
      `INSERT INTO battery_warnings (journey_id, battery_level, sent, cancelled)
       VALUES ($1, $2, false, $3)
       ON CONFLICT (journey_id, battery_level) DO UPDATE
       SET cancelled = CASE
         WHEN battery_warnings.sent = false AND $3::boolean = true THEN true
         ELSE battery_warnings.cancelled
       END
       RETURNING id, sent, cancelled, (xmax = 0) AS inserted;`,
      [jId, level, isCancelled],
    );
    const bwRow = upsertRes.rows[0];
    if (!bwRow) {
      return {
        recorded: false,
        sent: false,
        cancelled: isCancelled,
        primaryNotified: 0,
      };
    }

    if (isCancelled || bwRow.cancelled || bwRow.sent) {
      return {
        recorded: Boolean(bwRow.inserted) || isCancelled,
        sent: Boolean(bwRow.sent),
        cancelled: Boolean(bwRow.cancelled),
        primaryNotified: 0,
      };
    }

    // Filter guardians by allowlist FIRST, then compute lowest available tier
    const allGuardians = await SosRepository.findAcceptedGuardiansWithTier(
      row.user_id,
    );
    const allow = Array.isArray(row.trusted_contact_ids)
      ? new Set(row.trusted_contact_ids.map(Number))
      : null;
    const eligible = allow
      ? allGuardians.filter((g) => allow.has(g.id))
      : allGuardians;

    const tierSet = new Set(eligible.map((g) => g.priority_tier));
    const primaryTier = tierSet.has(1) ? 1 : tierSet.has(2) ? 2 : 3;
    const primaryGuardians = eligible.filter(
      (g) => g.priority_tier === primaryTier,
    );

    const lat =
      data.latitude ??
      (row.last_lat != null ? Number(row.last_lat) : Number(row.origin_lat));
    const lng =
      data.longitude ??
      (row.last_lng != null ? Number(row.last_lng) : Number(row.origin_lng));

    const walker = await UserRepository.findById(row.user_id);
    const walkerName = walker?.name || "Your contact";
    const mapLink = `https://maps.google.com/?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
    const fcmTokens: string[] = [];
    const seen = new Set<number>();

    for (const g of primaryGuardians) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      await SosRepository.createNotification({
        userId: g.id,
        senderId: row.user_id,
        senderName: walkerName,
        type: "low_battery",
        title: `${walkerName}'s battery is at ${level}%`,
        body: `Low battery warning during an active Safe Walk. Last known location: ${mapLink} (Not an SOS.)`,
        latitude: lat,
        longitude: lng,
        batteryPercentage: level,
        journeyId: jId,
        isTest: false,
      }).catch(() => {});
      if (g.fcm_token) fcmTokens.push(g.fcm_token);
    }

    const actuallySent = seen.size > 0;
    if (actuallySent) {
      await db
        .query(
          `UPDATE battery_warnings SET sent = true WHERE id = $1 AND cancelled = false;`,
          [bwRow.id],
        )
        .catch(() => {});
    }

    if (fcmTokens.length > 0) {
      FirebaseService.sendSafetyAlert(fcmTokens, {
        title: `${walkerName}'s battery is at ${level}%`,
        body: `Last known location shared before phone powers off.`,
        data: {
          type: "LOW_BATTERY",
          journeyId: String(jId),
          walkerName,
          batteryLevel: String(level),
          latitude: String(lat),
          longitude: String(lng),
        },
        color: "#F59E0B",
      }).catch(() => {});
    }

    return {
      recorded: true,
      sent: actuallySent,
      cancelled: false,
      primaryNotified: seen.size,
    };
  }

  static async getJourneyStatus(
    journeyId: string | number,
    userId: string | number,
    userRole?: string,
  ): Promise<any> {
    const row = await JourneyRepository.findById(journeyId);
    if (!row) {
      throw new AppError("Journey not found", 404);
    }
    const isStaff = userRole === "admin" || userRole === "moderator";
    const isOwner = String(row.user_id) === String(userId);
    const hasExplicitAllowlist = Array.isArray(row.trusted_contact_ids);
    const inAllowlist =
      !hasExplicitAllowlist ||
      row.trusted_contact_ids!.map(String).includes(String(userId));
    const isGuardian =
      !isStaff &&
      !isOwner &&
      inAllowlist &&
      (await SosRepository.isUserGuardian(row.user_id, userId));
    if (!isStaff && !isOwner && !isGuardian) {
      throw new AppError("Forbidden", 403);
    }

    return {
      id: row.id,
      status: row.status,
      type: row.type === "walk_with_me" ? "walk_with_me" : "safe_walk",
      mode: row.mode || "walk",
      escalationReason: row.escalation_reason || null,
      deviatedAt: row.deviated_at || null,
      escalatedAt: row.escalated_at || null,
      lastSeenAt: row.last_seen_at || row.started_at,
      expectedArrivalAt: row.expected_arrival_at || null,
    };
  }

  static async getActiveEscortForGuardian(
    guardianUserId: string | number,
    journeyId?: string | number | null,
  ): Promise<any | null> {
    const row = await JourneyRepository.findActiveEscortForGuardian(
      guardianUserId,
      journeyId,
    );
    if (!row) return null;

    const realLat =
      row.last_lat != null ? Number(row.last_lat) : Number(row.origin_lat);
    const realLng =
      row.last_lng != null ? Number(row.last_lng) : Number(row.origin_lng);

    return {
      id: row.id,
      userId: row.user_id,
      walkerName: row.walker_name || `User #${row.user_id}`,
      walkerPhone: row.walker_phone,
      origin: {
        latitude: Number(row.origin_lat),
        longitude: Number(row.origin_lng),
      },
      destination: {
        latitude: Number(row.dest_lat),
        longitude: Number(row.dest_lng),
      },
      currentLocation: {
        latitude: realLat,
        longitude: realLng,
      },
      lastLocation: {
        latitude: realLat,
        longitude: realLng,
      },
      battery: row.battery != null ? Number(row.battery) : null,
      speed: row.speed != null ? Number(row.speed) : null,
      status: row.status,
      type: row.type === "walk_with_me" ? "walk_with_me" : "safe_walk",
      mode:
        row.mode === "bicycle" ||
        row.mode === "bike" ||
        row.mode === "scooter" ||
        row.mode === "car"
          ? row.mode
          : "walk",
      plannedRoute: row.planned_route || null,
      startedAt:
        row.started_at instanceof Date
          ? row.started_at.toISOString()
          : String(row.started_at),
      lastSeenAt: row.last_seen_at || row.started_at,
      deviatedAt: row.deviated_at || null,
      expectedArrivalAt: row.expected_arrival_at,
    };
  }

  static async deleteJourney(
    journeyId: string | number,
    userId: string | number,
    userRole?: string,
  ): Promise<void> {
    const row = await JourneyRepository.findById(journeyId);
    if (!row) {
      throw new AppError("Journey not found", 404);
    }

    if (
      String(row.user_id) !== String(userId) &&
      userRole !== "admin" &&
      userRole !== "moderator"
    ) {
      throw new AppError("Forbidden: You do not own this journey", 403);
    }

    // Resolve linked watchdog SOS BEFORE delete (FK ON DELETE SET NULL would orphan it)
    await JourneyService.resolveLinkedWatchdogSos(
      Number(journeyId),
      "The walker deleted their Safe Walk.",
    );
    await db
      .query(
        `UPDATE threads SET closed_at = COALESCE(closed_at, NOW() + INTERVAL '24 hours') WHERE kind = 'journey' AND ref_id = $1;`,
        [Number(journeyId)],
      )
      .catch(() => {});

    await JourneyRepository.delete(journeyId, row.user_id);
    journeyDeviationSnooze.delete(Number(journeyId));
    WatchdogService.unregisterJourney(Number(journeyId));

    broadcastJourneyEnded({
      journeyId,
      userId: row.user_id,
      status: "deleted",
      guardianUserIds: row.trusted_contact_ids,
    });
  }
}
