import { Router, Response, NextFunction } from "express";
import { z } from "zod";
import {
  AuthenticatedRequest,
  authMiddleware,
  requireAdmin,
  requireStaff,
} from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  adminOpsWriteRateLimiter,
  createRateLimiter,
  deliveriesReadRateLimiter,
  userOrIpKeyGenerator,
} from "../middleware/rateLimiter";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";

const supportCreateSchema = z.object({
  category: z
    .enum(["bug", "safety", "account", "map", "suggestion", "other"])
    .default("bug"),
  subject: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(4000),
  deviceInfo: z.string().trim().max(240).optional().nullable(),
  appVersion: z.string().trim().max(40).optional().nullable(),
});

const supportUpdateSchema = z.object({
  status: z.enum(["open", "in_progress", "resolved", "dismissed"]),
  adminNote: z.string().trim().max(1000).optional().nullable(),
});

const supportCreateRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 10,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many problem reports submitted. Please try again later.",
});

function parsePosInt(raw: string | string[], label: string): number {
  const str = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = String(str ?? "").trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new AppError(`Invalid ${label}`, 400);
  }
  return n;
}

function serializeSupportReport(r: any, maskPii: boolean) {
  const email = r.user_email ? String(r.user_email) : null;
  const maskedEmail =
    email && maskPii
      ? email.replace(/^(.).*(@.*)$/, "$1***$2")
      : email;
  const rawName = r.user_name ? String(r.user_name) : null;
  const maskedName =
    rawName && maskPii ? `${rawName.trim().slice(0, 1)}***` : rawName;
  return {
    id: Number(r.id),
    userId: r.user_id != null ? Number(r.user_id) : null,
    userName: maskedName,
    userEmail: maskedEmail,
    category: r.category,
    subject: r.subject,
    description: r.description,
    deviceInfo: r.device_info || null,
    appVersion: r.app_version || null,
    status: r.status,
    adminNote: r.admin_note || null,
    resolvedBy: r.resolved_by != null ? Number(r.resolved_by) : null,
    resolvedAt:
      r.resolved_at instanceof Date
        ? r.resolved_at.toISOString()
        : r.resolved_at
          ? String(r.resolved_at)
          : null,
    createdAt:
      r.created_at instanceof Date
        ? r.created_at.toISOString()
        : String(r.created_at),
  };
}

/**
 * PUB-5: In-app "Report a Problem" / support feedback routes.
 */
const router = Router();
router.use(authMiddleware as any);

router.post(
  "/",
  supportCreateRateLimiter,
  validateBody(supportCreateSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await db.query(
        `INSERT INTO support_reports
           (user_id, category, subject, description, device_info, app_version)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, user_id, category, subject, description, device_info, app_version,
                   status, admin_note, resolved_by, resolved_at, created_at;`,
        [
          req.user?.id ?? null,
          req.body.category,
          req.body.subject,
          req.body.description,
          req.body.deviceInfo ?? null,
          req.body.appVersion ?? null,
        ],
      );
      res.status(201).json({
        success: true,
        report: serializeSupportReport(result.rows[0], false),
      });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/mine",
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await db.query(
        `SELECT id, user_id, category, subject, description, device_info, app_version,
                status, admin_note, resolved_by, resolved_at, created_at
         FROM support_reports
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 30;`,
        [req.user?.id],
      );
      res.status(200).json({
        success: true,
        reports: result.rows.map((r: any) => serializeSupportReport(r, false)),
      });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/",
  requireStaff as any,
  deliveriesReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const rawStatus = req.query.status;
      const validStatuses = ["open", "in_progress", "resolved", "dismissed"];
      const params: unknown[] = [];
      let where = "";
      if (rawStatus !== undefined && rawStatus !== "") {
        if (typeof rawStatus !== "string" || !validStatuses.includes(rawStatus.trim())) {
          throw new AppError("Invalid status filter", 400);
        }
        params.push(rawStatus.trim());
        where = "WHERE sr.status = $1";
      }
      const result = await db.query(
        `SELECT sr.id, sr.user_id, u.name AS user_name, u.email AS user_email,
                sr.category, sr.subject, sr.description, sr.device_info, sr.app_version,
                sr.status, sr.admin_note, sr.resolved_by, sr.resolved_at, sr.created_at
         FROM support_reports sr
         LEFT JOIN users u ON u.id = sr.user_id
         ${where}
         ORDER BY
           CASE sr.status WHEN 'open' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END ASC,
           sr.created_at DESC
         LIMIT 200;`,
        params,
      );
      const maskPii = req.user?.role === "moderator";
      res.status(200).json({
        success: true,
        reports: result.rows.map((r: any) => serializeSupportReport(r, maskPii)),
      });
    } catch (err) {
      next(err);
    }
  },
);

router.patch(
  "/:id",
  requireAdmin as any,
  adminOpsWriteRateLimiter,
  validateBody(supportUpdateSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const reportId = parsePosInt(req.params.id, "support report ID");
      const isClosing =
        req.body.status === "resolved" || req.body.status === "dismissed";
      const hasAdminNote = Object.prototype.hasOwnProperty.call(
        req.body,
        "adminNote",
      );
      const nextNote =
        req.body.adminNote == null || String(req.body.adminNote).trim() === ""
          ? null
          : String(req.body.adminNote).trim();
      const result = await db.query(
        `UPDATE support_reports
         SET status = $2,
             admin_note = CASE WHEN $6::boolean THEN $3 ELSE admin_note END,
             resolved_by = CASE WHEN $4::boolean THEN $5 ELSE NULL END,
             resolved_at = CASE WHEN $4::boolean THEN COALESCE(resolved_at, NOW()) ELSE NULL END
         WHERE id = $1
         RETURNING id, user_id, category, subject, description, device_info, app_version,
                   status, admin_note, resolved_by, resolved_at, created_at;`,
        [
          reportId,
          req.body.status,
          nextNote,
          isClosing,
          req.user?.id ?? null,
          hasAdminNote,
        ],
      );
      if (result.rows.length === 0) {
        throw new AppError("Support report not found", 404);
      }
      await db
        .query(
          `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
           VALUES ($1, 'support_report_update', 'support_report', $2, $3::jsonb);`,
          [
            req.user?.id ?? null,
            reportId,
            JSON.stringify({ status: req.body.status, actorRole: req.user?.role }),
          ],
        )
        .catch(() => {});
      res.status(200).json({
        success: true,
        report: serializeSupportReport(result.rows[0], false),
      });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
