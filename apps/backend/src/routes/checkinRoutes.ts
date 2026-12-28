import { Router, Response, NextFunction } from "express";
import { authMiddleware, AuthenticatedRequest } from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import { checkinWriteRateLimiter } from "../middleware/rateLimiter";
import { checkinCreateSchema } from "../validation/schemas";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";
import { SosRepository } from "../repositories/sosRepository";
import { UserRepository } from "../repositories/userRepository";
import { EscalationService } from "../services/escalationService";
import { WatchdogService } from "../services/watchdogService";
import { FirebaseService } from "../services/firebaseService";
import { broadcastSosStatus } from "../sockets/journeySocket";
import { SafetyCheckin } from "@safora/shared-types";

const MAX_ACTIVE_CHECKINS = 5;

const router = Router();
router.use(authMiddleware as any);

function parsePositiveId(raw: unknown): number {
  if (typeof raw === "string" && !/^\d+$/.test(raw.trim())) {
    throw new AppError("Invalid check-in ID", 400);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError("Invalid check-in ID", 400);
  }
  return n;
}

function mapRow(r: any): SafetyCheckin {
  return {
    id: r.id,
    userId: r.user_id,
    reason: r.reason || null,
    dueAt: r.due_at instanceof Date ? r.due_at.toISOString() : String(r.due_at),
    extensions: Number(r.extensions || 0),
    contactIds: Array.isArray(r.contact_ids) ? r.contact_ids.map(Number) : [],
    status: r.status,
    createdAt:
      r.created_at instanceof Date
        ? r.created_at.toISOString()
        : String(r.created_at),
    resolvedAt: r.resolved_at
      ? r.resolved_at instanceof Date
        ? r.resolved_at.toISOString()
        : String(r.resolved_at)
      : null,
  };
}

// GET /api/checkins — list caller's check-ins (active first)
router.get(
  "/",
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const result = await db.query(
        `SELECT * FROM checkins
         WHERE user_id = $1
         ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, due_at ASC
         LIMIT 50;`,
        [req.user.id],
      );
      res.status(200).json({
        success: true,
        checkins: result.rows.map(mapRow),
      });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/checkins — start a Safety Check-In timer (15 min to 8 hours)
router.post(
  "/",
  checkinWriteRateLimiter,
  validateBody(checkinCreateSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const { reason, durationMinutes, contactIds } = req.body;

      // Strictly validate supplied contactIds belong to the caller AND are accepted verified guardians
      let validContactIds: number[] = [];
      if (Array.isArray(contactIds) && contactIds.length > 0) {
        const accepted = await SosRepository.findAcceptedGuardiansWithTier(
          req.user.id,
        );
        const acceptedContactIds = new Set(accepted.map((g) => g.contact_id));
        const requested = Array.from(new Set(contactIds.map(Number)));
        for (const cid of requested) {
          if (!acceptedContactIds.has(cid)) {
            throw new AppError(
              `Contact #${cid} must be one of your accepted, verified guardians`,
              400,
            );
          }
        }
        validContactIds = requested;
      }

      // Atomically enforce MAX_ACTIVE_CHECKINS per user using a transaction-scoped advisory lock
      const client = await db.connect();
      let row: any;
      try {
        await client.query("BEGIN");
        await client.query(`SELECT pg_advisory_xact_lock($1::bigint);`, [
          9001000000 + Number(req.user.id),
        ]);
        const countRes = await client.query(
          `SELECT COUNT(*) AS count FROM checkins WHERE user_id = $1 AND status = 'active';`,
          [req.user.id],
        );
        if (parseInt(countRes.rows[0]?.count || "0", 10) >= MAX_ACTIVE_CHECKINS) {
          throw new AppError(
            `Maximum of ${MAX_ACTIVE_CHECKINS} active check-ins allowed at once`,
            400,
          );
        }
        const result = await client.query(
          `INSERT INTO checkins (user_id, reason, due_at, extensions, contact_ids, status)
           VALUES ($1, $2, CURRENT_TIMESTAMP + make_interval(mins => $3::int), 0, $4::int[], 'active')
           RETURNING *;`,
          [req.user.id, reason || null, durationMinutes, validContactIds],
        );
        row = result.rows[0];
        await client.query("COMMIT");
      } catch (txErr) {
        await client.query("ROLLBACK").catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
      WatchdogService.registerCheckin(Number(row.id), row.due_at);

      res.status(201).json({
        success: true,
        message: "Safety Check-In started",
        checkin: mapRow(row),
      });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/checkins/:id/ok — confirm safe ("I'm safe"), works for both active and escalated check-ins
router.post(
  "/:id/ok",
  checkinWriteRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const id = parsePositiveId(req.params.id);

      const existingRes = await db.query(
        `SELECT * FROM checkins WHERE id = $1 AND user_id = $2 LIMIT 1;`,
        [id, req.user.id],
      );
      if (existingRes.rows.length === 0) {
        throw new AppError("Check-in not found", 404);
      }
      const existing = existingRes.rows[0];
      if (existing.status !== "active" && existing.status !== "escalated") {
        throw new AppError("Check-in is already closed", 409);
      }

      const result = await db.query(
        `UPDATE checkins
         SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND user_id = $2 AND status IN ('active', 'escalated')
         RETURNING *;`,
        [id, req.user.id],
      );
      const row = result.rows[0];
      if (!row) {
        throw new AppError("Check-in is already closed", 409);
      }
      WatchdogService.unregisterCheckin(Number(row.id));

      // If check-in already triggered a watchdog SOS, resolve it & send idempotent all-clear
      if (row.sos_id) {
        EscalationService.clearActiveLadder(Number(row.sos_id));
        const sosRes = await db
          .query(
            `UPDATE sos_alerts
             SET status = 'resolved',
                 resolved_at = COALESCE(resolved_at, NOW())
             WHERE id = $1 AND user_id = $2 AND status <> 'resolved'
             RETURNING id, user_id, is_test;`,
            [row.sos_id, req.user.id],
          )
          .catch(() => ({ rows: [] as any[] }));
        await db
          .query(
            `UPDATE threads
             SET closed_at = COALESCE(closed_at, NOW() + INTERVAL '24 hours')
             WHERE kind = 'sos' AND ref_id = $1;`,
            [Number(row.sos_id)],
          )
          .catch(() => {});
        for (const s of sosRes.rows) {
          EscalationService.clearActiveLadder(Number(s.id));
          broadcastSosStatus({
            alertId: s.id,
            userId: s.user_id,
            status: "resolved",
            isTest: Boolean(s.is_test),
          });
        }
        await EscalationService.sendAllClear({
          sosId: Number(row.sos_id),
          reason: "The walker confirmed they are safe after a missed check-in.",
        }).catch(() => {});
      } else if (Array.isArray(row.contact_ids) && row.contact_ids.length > 0) {
        // Routine safe completion: notify selected accepted guardians
        const walker = await UserRepository.findById(req.user.id);
        const firstName = (walker?.name || "Your contact").split(/\s+/)[0];
        const guardians = await SosRepository.findAcceptedGuardiansWithTier(
          req.user.id,
        );
        const selected = new Set(row.contact_ids.map(Number));
        const fcmTokens: string[] = [];
        for (const g of guardians) {
          if (!selected.has(g.contact_id)) continue;
          await SosRepository.createNotification({
            userId: g.id,
            senderId: req.user.id,
            senderName: walker?.name || "Your contact",
            type: "sos_all_clear",
            title: `${firstName} checked in safe`,
            body: `Safety Check-In completed. All good!`,
            isTest: false,
          }).catch(() => {});
          if (g.fcm_token) fcmTokens.push(g.fcm_token);
        }
        if (fcmTokens.length > 0) {
          FirebaseService.sendSafetyAlert(fcmTokens, {
            title: `${firstName} checked in safe`,
            body: "Safety Check-In completed. All good!",
            data: { type: "CHECKIN_OK", checkinId: String(row.id) },
            color: "#10B981",
          }).catch(() => {});
        }
      }

      res.status(200).json({
        success: true,
        message: "Check-in confirmed safe",
        checkin: mapRow(row),
      });
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/checkins/:id/extend — add 15 minutes (max 3 times)
router.post(
  "/:id/extend",
  checkinWriteRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const id = parsePositiveId(req.params.id);

      const checkRes = await db.query(
        `SELECT status, extensions FROM checkins WHERE id = $1 AND user_id = $2 LIMIT 1;`,
        [id, req.user.id],
      );
      if (checkRes.rows.length === 0) {
        throw new AppError("Check-in not found", 404);
      }
      if (checkRes.rows[0].status !== "active") {
        throw new AppError("Check-in is no longer active", 409);
      }
      if (Number(checkRes.rows[0].extensions) >= 3) {
        throw new AppError(
          "Maximum of 3 extensions (45 minutes) reached for this check-in",
          400,
        );
      }

      const result = await db.query(
        `UPDATE checkins
         SET extensions = extensions + 1,
             due_at = due_at + INTERVAL '15 minutes',
             reminder_sent_at = NULL,
             due_notified_at = NULL
         WHERE id = $1 AND user_id = $2 AND status = 'active' AND extensions < 3
         RETURNING *;`,
        [id, req.user.id],
      );
      if (result.rows.length === 0) {
        throw new AppError(
          "Maximum of 3 extensions reached for this check-in",
          400,
        );
      }

      const updatedRow = result.rows[0];
      WatchdogService.registerCheckin(Number(updatedRow.id), updatedRow.due_at);

      res.status(200).json({
        success: true,
        message: "Check-in extended by 15 minutes",
        checkin: mapRow(updatedRow),
      });
    } catch (err) {
      next(err);
    }
  },
);

// DELETE /api/checkins/:id — cancel check-in
router.delete(
  "/:id",
  checkinWriteRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new AppError("Unauthorized", 401);
      const id = parsePositiveId(req.params.id);

      const result = await db.query(
        `UPDATE checkins
         SET status = 'cancelled', resolved_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND user_id = $2 AND status = 'active'
         RETURNING id;`,
        [id, req.user.id],
      );
      if (result.rows.length === 0) {
        throw new AppError("Active check-in not found", 404);
      }

      WatchdogService.unregisterCheckin(id);
      res.status(200).json({
        success: true,
        message: "Check-in cancelled",
      });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
