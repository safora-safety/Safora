import { Router, Response, NextFunction } from "express";
import { authMiddleware, AuthenticatedRequest } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import { scheduledWalkRateLimiter } from "../middleware/rateLimiter";
import {
  scheduledWalkCreateSchema,
  scheduledWalkUpdateSchema,
} from "../validation/schemas";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import { WatchdogService } from "../services/watchdogService";
import { ScheduledWalk } from "@safora/shared-types";

const MAX_SCHEDULED_WALKS = 20;

const router = Router();
router.use(authMiddleware as any);

function parsePositiveId(raw: unknown): number {
  if (typeof raw === "string" && !/^\d+$/.test(raw.trim())) {
    throw new AppError("Invalid scheduled walk ID", 400);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError("Invalid scheduled walk ID", 400);
  }
  return n;
}

function mapRow(r: any): ScheduledWalk {
  return {
    id: r.id,
    userId: r.user_id,
    destinationLat:
      r.destination_lat != null ? Number(r.destination_lat) : null,
    destinationLng:
      r.destination_lng != null ? Number(r.destination_lng) : null,
    destinationLabel: r.destination_label || null,
    dayOfWeek: Array.isArray(r.day_of_week) ? r.day_of_week.map(Number) : [],
    timeOfDay: String(r.time_of_day).slice(0, 5),
    active: Boolean(r.active),
    createdAt:
      r.created_at instanceof Date
        ? r.created_at.toISOString()
        : String(r.created_at),
  };
}

// GET /api/scheduled-walks
router.get(
  "/",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const result = await db.query(
        `SELECT * FROM scheduled_walks WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50;`,
        [req.user.id],
      );
      res.status(200).json({
        success: true,
        scheduledWalks: result.rows.map(mapRow),
      });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/scheduled-walks (reminder only — never auto-starts tracking)
router.post(
  "/",
  scheduledWalkRateLimiter,
  validateBody(scheduledWalkCreateSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const countRes = await db.query(
        `SELECT COUNT(*) AS count FROM scheduled_walks WHERE user_id = $1;`,
        [req.user.id],
      );
      if (parseInt(countRes.rows[0]?.count || "0", 10) >= MAX_SCHEDULED_WALKS) {
        throw new AppError(
          `Maximum of ${MAX_SCHEDULED_WALKS} scheduled walks allowed`,
          400,
        );
      }

      const {
        destinationLat,
        destinationLng,
        destinationLabel,
        dayOfWeek,
        timeOfDay,
        active,
      } = req.body;

      const result = await db.query(
        `INSERT INTO scheduled_walks
           (user_id, destination_lat, destination_lng, destination_label, day_of_week, time_of_day, active)
         VALUES ($1, $2, $3, $4, $5::smallint[], $6::time, $7)
         RETURNING *;`,
        [
          req.user.id,
          destinationLat ?? null,
          destinationLng ?? null,
          destinationLabel ?? null,
          Array.from(new Set(dayOfWeek || [])),
          timeOfDay,
          active ?? true,
        ],
      );

      const row = result.rows[0];
      if (row.active) {
        WatchdogService.registerScheduledWalk(row);
      }

      res.status(201).json({
        success: true,
        message: "Scheduled walk reminder created",
        scheduledWalk: mapRow(row),
      });
    } catch (err) {
      next(err);
    }
  },
);

// PATCH /api/scheduled-walks/:id
router.patch(
  "/:id",
  scheduledWalkRateLimiter,
  validateBody(scheduledWalkUpdateSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const id = parsePositiveId(req.params.id);

      const existingRes = await db.query(
        `SELECT * FROM scheduled_walks WHERE id = $1 AND user_id = $2 LIMIT 1;`,
        [id, req.user.id],
      );
      if (existingRes.rows.length === 0) {
        throw new AppError("Scheduled walk not found", 404);
      }
      const existing = existingRes.rows[0];
      const b = req.body;

      const nextLat =
        b.destinationLat !== undefined
          ? b.destinationLat
          : existing.destination_lat;
      const nextLng =
        b.destinationLng !== undefined
          ? b.destinationLng
          : existing.destination_lng;
      if ((nextLat == null) !== (nextLng == null)) {
        throw new AppError(
          "Both destinationLat and destinationLng must be set or both cleared",
          400,
        );
      }

      const result = await db.query(
        `UPDATE scheduled_walks
         SET destination_lat = $3,
             destination_lng = $4,
             destination_label = $5,
             day_of_week = $6::smallint[],
             time_of_day = $7::time,
             active = $8
         WHERE id = $1 AND user_id = $2
         RETURNING *;`,
        [
          id,
          req.user.id,
          nextLat,
          nextLng,
          b.destinationLabel !== undefined
            ? b.destinationLabel
            : existing.destination_label,
          b.dayOfWeek !== undefined
            ? Array.from(new Set(b.dayOfWeek))
            : existing.day_of_week,
          b.timeOfDay !== undefined ? b.timeOfDay : existing.time_of_day,
          b.active !== undefined ? b.active : existing.active,
        ],
      );

      const row = result.rows[0];
      if (row.active) {
        WatchdogService.registerScheduledWalk(row);
      } else {
        WatchdogService.unregisterScheduledWalk(id);
      }

      res.status(200).json({
        success: true,
        message: "Scheduled walk updated",
        scheduledWalk: mapRow(row),
      });
    } catch (err) {
      next(err);
    }
  },
);

// DELETE /api/scheduled-walks/:id
router.delete(
  "/:id",
  scheduledWalkRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const id = parsePositiveId(req.params.id);

      const result = await db.query(
        `DELETE FROM scheduled_walks WHERE id = $1 AND user_id = $2 RETURNING id;`,
        [id, req.user.id],
      );
      if (result.rows.length === 0) {
        throw new AppError("Scheduled walk not found", 404);
      }

      WatchdogService.unregisterScheduledWalk(id);

      res.status(200).json({
        success: true,
        message: "Scheduled walk deleted",
      });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
