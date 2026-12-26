import { Response, NextFunction } from "express";
import { AuthenticatedRequest } from "../middleware/auth";
import { JourneyService } from "../services/journeyService";
import { JourneyRepository } from "../repositories/journeyRepository";
import { WatchdogService } from "../services/watchdogService";
import { broadcastJourneyEnded } from "../sockets/journeySocket";
import { AppError } from "../errors/AppError";

function parsePositiveId(raw: unknown, label = "ID"): number {
  if (typeof raw !== "string" && typeof raw !== "number") {
    throw new AppError(`Invalid ${label}`, 400);
  }
  if (typeof raw === "string" && !/^\d+$/.test(raw.trim())) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return num;
}

export async function getActiveJourneys(
  _req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rows = await JourneyRepository.findActiveJourneys();
    const journeys = rows.map((r) => {
      const realLat =
        r.last_lat != null ? Number(r.last_lat) : Number(r.origin_lat);
      const realLng =
        r.last_lng != null ? Number(r.last_lng) : Number(r.origin_lng);

      return {
        id: r.id,
        userId: r.user_id,
        userName: r.user_name || `User #${r.user_id}`,
        userPhone: r.user_phone,
        userEmail: r.user_email,
        origin: {
          latitude: Number(r.origin_lat),
          longitude: Number(r.origin_lng),
          name: "Origin Checkpoint",
        },
        destination: {
          latitude: Number(r.dest_lat),
          longitude: Number(r.dest_lng),
          name: "Target Destination",
        },
        currentLocation: {
          latitude: realLat,
          longitude: realLng,
        },
        lastLocation: {
          latitude: realLat,
          longitude: realLng,
        },
        lastSeenAt: r.last_seen_at || r.started_at,
        deviatedAt: r.deviated_at || null,
        status: r.status,
        type: r.type === "walk_with_me" ? "walk_with_me" : "safe_walk",
        mode: r.mode || "walk",
        escalationReason: r.escalation_reason || null,
        startedAt:
          r.started_at instanceof Date
            ? r.started_at.toISOString()
            : String(r.started_at),
        expectedArrivalAt: r.expected_arrival_at,
        expectedDurationMins: 15,
      };
    });

    res.status(200).json({
      success: true,
      count: journeys.length,
      journeys,
    });
  } catch (err) {
    next(err);
  }
}

export async function getAllJourneys(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawLimit = parseInt(String(req.query.limit || "100"), 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(200, Math.max(1, rawLimit))
      : 100;
    const rawPage = parseInt(String(req.query.page || "1"), 10);
    const page = Number.isFinite(rawPage) ? Math.max(1, rawPage) : 1;
    const offset = (page - 1) * limit;
    const status = req.query.status as string | undefined;
    const [rows, totalCount] = await Promise.all([
      JourneyRepository.findAll(limit, status, offset),
      JourneyRepository.countAll(status),
    ]);
    const journeys = rows.map((r) => {
      const realLat =
        r.last_lat != null ? Number(r.last_lat) : Number(r.origin_lat);
      const realLng =
        r.last_lng != null ? Number(r.last_lng) : Number(r.origin_lng);

      return {
        id: r.id,
        userId: r.user_id,
        userName: r.user_name || `User #${r.user_id}`,
        userPhone: r.user_phone,
        userEmail: r.user_email,
        origin: {
          latitude: Number(r.origin_lat),
          longitude: Number(r.origin_lng),
          name: "Origin Checkpoint",
        },
        destination: {
          latitude: Number(r.dest_lat),
          longitude: Number(r.dest_lng),
          name: "Target Destination",
        },
        currentLocation: {
          latitude: realLat,
          longitude: realLng,
        },
        lastLocation: {
          latitude: realLat,
          longitude: realLng,
        },
        plannedRoute: r.planned_route || null,
        status: r.status,
        type: r.type === "walk_with_me" ? "walk_with_me" : "safe_walk",
        mode: r.mode || "walk",
        escalationReason: r.escalation_reason || null,
        startedAt:
          r.started_at instanceof Date
            ? r.started_at.toISOString()
            : String(r.started_at),
        endedAt:
          r.ended_at instanceof Date
            ? r.ended_at.toISOString()
            : r.ended_at
              ? String(r.ended_at)
              : null,
        deviatedAt: r.deviated_at || null,
        battery: (r as any).battery ?? null,
        speed: (r as any).speed ?? null,
        expectedDurationMins: 15,
      };
    });

    res.status(200).json({
      success: true,
      count: journeys.length,
      journeys,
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

export async function updateJourneyStatus(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = parsePositiveId(req.params.id, "journey ID");
    const { status } = req.body || {};
    if (
      !status ||
      !["active", "deviated", "completed", "cancelled"].includes(status)
    ) {
      throw new AppError(
        "Invalid status. Allowed values: 'active', 'deviated', 'completed', 'cancelled'",
        400,
      );
    }

    const updated = await JourneyRepository.updateStatusByStaff(id, status);
    if (!updated) {
      throw new AppError("Journey not found", 404);
    }

    if (status === "completed" || status === "cancelled") {
      WatchdogService.unregisterJourney(id);
      broadcastJourneyEnded({
        journeyId: id,
        userId: updated.user_id,
        status,
        guardianUserIds: updated.trusted_contact_ids,
      });
    } else if (status === "active") {
      await JourneyRepository.clearDeviatedAt(id);
      WatchdogService.clearDeviated(id);
    } else if (status === "deviated") {
      const now = new Date();
      await JourneyRepository.setDeviatedAt(id, now);
      WatchdogService.setDeviated(id, now);
    }

    res.status(200).json({
      success: true,
      message: `Journey #${id} status updated to '${status}'`,
      journey: updated,
    });
  } catch (err) {
    next(err);
  }
}

export async function startJourney(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const body = req.body || {};

    const journey = await JourneyService.startJourney({
      userId: req.user.id,
      origin: body.origin,
      destination: body.destination,
      plannedRoute: body.planned_route,
      expectedDurationMinutes: body.expected_duration_minutes,
      trustedContactIds: body.trusted_contact_ids,
      type: body.type,
      mode: body.mode,
    });

    res.status(201).json({
      success: true,
      message: "Safe Walk session started",
      journey,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateLocation(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = parsePositiveId(req.params.id, "journey ID");
    const body = req.body || {};
    const result = await JourneyService.updateLocation(
      id,
      {
        latitude: body.latitude,
        longitude: body.longitude,
      },
      {
        speed: body.speed,
        battery: body.battery,
        userId: req.user?.id,
        userRole: req.user?.role,
      },
    );

    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (err) {
    next(err);
  }
}

export async function confirmSafe(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = parsePositiveId(req.params.id, "journey ID");
    const result = await JourneyService.confirmSafe(
      id,
      req.user?.id,
      req.user?.role,
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function completeJourney(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = parsePositiveId(req.params.id, "journey ID");
    await JourneyService.completeJourney(id, req.user?.id, req.user?.role);
    res.status(200).json({
      success: true,
      message: "Journey completed safely",
    });
  } catch (err) {
    next(err);
  }
}

export async function cancelJourney(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const id = parsePositiveId(req.params.id, "journey ID");
    await JourneyService.cancelJourney(id, req.user?.id, req.user?.role);
    res.status(200).json({
      success: true,
      message: "Journey cancelled",
    });
  } catch (err) {
    next(err);
  }
}

export async function getActiveEscort(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const escort = await JourneyService.getActiveEscortForGuardian(req.user.id);
    res.status(200).json({
      success: true,
      escort,
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteJourney(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const id = parsePositiveId(req.params.id, "journey ID");
    await JourneyService.deleteJourney(id, req.user.id, req.user.role);
    res.status(200).json({
      success: true,
      message: "Journey deleted",
    });
  } catch (err) {
    next(err);
  }
}

export async function getCorridorConfig(
  _req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const thresholdMeters = JourneyService.getCorridorThreshold();
    res.status(200).json({
      success: true,
      deviationThresholdMeters: thresholdMeters,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateCorridorConfig(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const body = req.body || {};
    const meters = Number(
      body.deviationThresholdMeters ?? body.thresholdMeters,
    );
    if (!Number.isFinite(meters) || meters < 20 || meters > 1000) {
      throw new AppError(
        "deviationThresholdMeters must be a number between 20 and 1000 meters",
        400,
      );
    }
    const updated = JourneyService.setCorridorThreshold(meters);
    res.status(200).json({
      success: true,
      deviationThresholdMeters: updated,
      message: `Corridor deviation threshold updated to ${updated}m`,
    });
  } catch (err) {
    next(err);
  }
}

export async function extendJourney(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const id = parsePositiveId(req.params.id, "journey ID");
    const journey = await JourneyService.extendJourney(
      id,
      req.user.id,
      req.user.role,
      Number(req.body?.minutes ?? 15),
    );
    res.status(200).json({
      success: true,
      message: "Journey extended",
      journey,
    });
  } catch (err) {
    next(err);
  }
}

export async function recordBatteryWarning(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const id = parsePositiveId(req.params.id, "journey ID");
    const result = await JourneyService.recordBatteryWarning(
      id,
      req.user.id,
      req.user.role,
      req.body,
    );
    res.status(200).json({
      success: true,
      ...result,
    });
  } catch (err) {
    next(err);
  }
}

export async function getJourneyStatus(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw new AppError("Unauthorized", 401);
    const id = parsePositiveId(req.params.id, "journey ID");
    const status = await JourneyService.getJourneyStatus(
      id,
      req.user.id,
      req.user.role,
    );
    res.status(200).json({
      success: true,
      journey: status,
    });
  } catch (err) {
    next(err);
  }
}
