import crypto from "crypto";
import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import {
  AuthenticatedRequest,
  authMiddleware,
} from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  createRateLimiter,
  spatialReadRateLimiter,
  userOrIpKeyGenerator,
} from "../middleware/rateLimiter";
import { db } from "../config/database";
import { JourneyRepository } from "../repositories/journeyRepository";
import { AppError } from "../errors/AppError";

const createTrackingLinkSchema = z.object({
  label: z.string().trim().max(80).optional().nullable(),
  expiresInHours: z.coerce.number().int().min(1).max(24).default(4),
});

const trackingLinkReadLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many tracking link requests. Please slow down.",
});

const trackingLinkCreateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: userOrIpKeyGenerator,
  message: "Too many tracking links created. Please slow down.",
});

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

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

function getWebTrackingBaseUrl(): string {
  const raw = (
    process.env.TRACKING_WEB_BASE_URL ||
    process.env.ADMIN_PORTAL_URL ||
    process.env.ADMIN_WEB_URL ||
    "https://safora-admin.onrender.com"
  )
    .trim()
    .replace(/\/+$/, "");
  return raw.startsWith("https://") || raw.startsWith("http://")
    ? raw
    : "https://safora-admin.onrender.com";
}

function serializeTrackingLink(r: any) {
  return {
    id: Number(r.id),
    journeyId: Number(r.journey_id),
    label: r.label || null,
    expiresAt:
      r.expires_at instanceof Date
        ? r.expires_at.toISOString()
        : String(r.expires_at),
    revokedAt:
      r.revoked_at instanceof Date
        ? r.revoked_at.toISOString()
        : r.revoked_at
          ? String(r.revoked_at)
          : null,
    viewCount: Number(r.view_count || 0),
    createdAt:
      r.created_at instanceof Date
        ? r.created_at.toISOString()
        : String(r.created_at),
  };
}

/**
 * Registers owner-authenticated TRK-6 endpoints onto journeyRoutes:
 *   POST /api/journeys/:id/tracking-links
 *   GET  /api/journeys/:id/tracking-links
 */
export function registerJourneyTrackingLinkRoutes(router: Router): void {
  router.post(
    "/:id/tracking-links",
    trackingLinkCreateLimiter,
    validateBody(createTrackingLinkSchema),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const journeyId = parsePosInt(req.params.id, "journey ID");
        const journey = await JourneyRepository.findById(journeyId);
        if (!journey) {
          throw new AppError("Journey not found", 404);
        }
        if (String(journey.user_id) !== String(req.user?.id)) {
          throw new AppError("Forbidden: You do not own this journey", 403);
        }
        if (journey.status !== "active" && journey.status !== "deviated") {
          throw new AppError(
            "Tracking links can only be created for active journeys",
            409,
          );
        }

        const rawToken = crypto.randomBytes(24).toString("base64url");
        const tokenHash = hashToken(rawToken);
        const expiresAt = new Date(
          Date.now() + Number(req.body.expiresInHours || 4) * 3600 * 1000,
        );

        const ins = await db.query(
          `INSERT INTO tracking_links (journey_id, created_by, token_hash, label, expires_at)
           SELECT j.id, $2, $3, $4, $5
           FROM journeys j
           WHERE j.id = $1
             AND j.user_id = $2
             AND j.status IN ('active', 'deviated')
           RETURNING id, journey_id, label, expires_at, revoked_at, view_count, created_at;`,
          [
            journeyId,
            req.user?.id ?? null,
            tokenHash,
            req.body.label ?? null,
            expiresAt,
          ],
        );

        if (ins.rows.length === 0) {
          throw new AppError(
            "Tracking links can only be created for active journeys",
            409,
          );
        }

        const link = serializeTrackingLink(ins.rows[0]);
        const shareUrl = `${getWebTrackingBaseUrl()}/track/${rawToken}`;

        res.status(201).json({
          success: true,
          link,
          token: rawToken,
          shareUrl,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id/tracking-links",
    trackingLinkReadLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const journeyId = parsePosInt(req.params.id, "journey ID");
        const journey = await JourneyRepository.findById(journeyId);
        if (!journey) {
          throw new AppError("Journey not found", 404);
        }
        if (String(journey.user_id) !== String(req.user?.id)) {
          throw new AppError("Forbidden: You do not own this journey", 403);
        }

        const result = await db.query(
          `SELECT id, journey_id, label, expires_at, revoked_at, view_count, created_at
           FROM tracking_links
           WHERE journey_id = $1
           ORDER BY created_at DESC
           LIMIT 20;`,
          [journeyId],
        );
        res.status(200).json({
          success: true,
          links: result.rows.map(serializeTrackingLink),
        });
      } catch (err) {
        next(err);
      }
    },
  );
}

/**
 * Authenticated link revocation router mounted at /api/tracking-links
 */
export const trackingLinksRouter = Router();
trackingLinksRouter.use(authMiddleware as any);

trackingLinksRouter.delete(
  "/:id",
  trackingLinkCreateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const linkId = parsePosInt(req.params.id, "tracking link ID");
      const resDel = await db.query(
        `UPDATE tracking_links tl
         SET revoked_at = NOW()
         FROM journeys j
         WHERE tl.id = $1
           AND tl.journey_id = j.id
           AND (j.user_id = $2 OR tl.created_by = $2)
           AND tl.revoked_at IS NULL
         RETURNING tl.id;`,
        [linkId, req.user?.id],
      );
      if (resDel.rows.length === 0) {
        throw new AppError("Tracking link not found", 404);
      }
      res.status(200).json({ success: true, revoked: true });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * Public, rate-limited live view endpoint mounted at /api/track
 * Returns minimal fields only (no email, phone, userId) with Cache-Control: no-store.
 * Returns identical 404 for unknown, expired, or revoked tokens (no oracle!).
 */
export const publicTrackRouter = Router();

publicTrackRouter.get(
  "/:token",
  spatialReadRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Referrer-Policy", "no-referrer");

    try {
      const rawToken = String(req.params.token || "").trim();
      if (!rawToken || rawToken.length < 16 || rawToken.length > 128) {
        throw new AppError("Tracking link is unavailable", 404);
      }
      const tokenHash = hashToken(rawToken);
      const q = await db.query(
        `SELECT tl.id AS link_id,
                tl.expires_at,
                tl.revoked_at,
                tl.journey_id,
                j.status,
                j.mode,
                j.type,
                j.planned_route,
                j.started_at,
                j.ended_at,
                j.last_seen_at,
                ST_Y(j.origin::geometry) AS origin_lat,
                ST_X(j.origin::geometry) AS origin_lng,
                ST_Y(j.destination::geometry) AS dest_lat,
                ST_X(j.destination::geometry) AS dest_lng,
                ST_Y(j.last_location::geometry) AS last_lat,
                ST_X(j.last_location::geometry) AS last_lng,
                u.name AS walker_name
         FROM tracking_links tl
         JOIN journeys j ON j.id = tl.journey_id
         LEFT JOIN users u ON u.id = j.user_id
         WHERE tl.token_hash = $1
           AND tl.revoked_at IS NULL
           AND tl.expires_at > NOW()
         LIMIT 1;`,
        [tokenHash],
      );

      if (q.rows.length === 0) {
        throw new AppError("Tracking link is unavailable", 404);
      }

      const row = q.rows[0];
      const expired =
        row.expires_at && new Date(row.expires_at).getTime() <= Date.now();
      if (row.revoked_at || expired) {
        throw new AppError("Tracking link is unavailable", 404);
      }

      // Increment view count best-effort only while still active & unexpired
      db.query(
        `UPDATE tracking_links
         SET view_count = view_count + 1, last_viewed_at = NOW()
         WHERE id = $1
           AND revoked_at IS NULL
           AND expires_at > NOW();`,
        [row.link_id],
      ).catch(() => {});

      const firstName = String(row.walker_name || "Walker")
        .trim()
        .split(/\s+/)[0]
        .slice(0, 40);

      const toFiniteCoord = (val: unknown): number | null => {
        if (val == null || val === "") return null;
        const n = Number(val);
        return Number.isFinite(n) ? n : null;
      };

      let plannedRoute: Array<{ latitude: number; longitude: number }> = [];
      try {
        const parsed =
          typeof row.planned_route === "string"
            ? JSON.parse(row.planned_route)
            : row.planned_route;
        if (Array.isArray(parsed)) {
          plannedRoute = parsed
            .slice(0, 1000)
            .map((p: any) => {
              if (Array.isArray(p) && p.length >= 2) {
                const lat = toFiniteCoord(p[0]);
                const lng = toFiniteCoord(p[1]);
                return lat != null && lng != null ? { latitude: lat, longitude: lng } : null;
              }
              if (p && typeof p === "object") {
                const lat = toFiniteCoord(p.latitude ?? p.lat);
                const lng = toFiniteCoord(p.longitude ?? p.lng);
                return lat != null && lng != null ? { latitude: lat, longitude: lng } : null;
              }
              return null;
            })
            .filter(
              (pt): pt is { latitude: number; longitude: number } => pt !== null,
            );
        }
      } catch {}

      const currentLat =
        toFiniteCoord(row.last_lat) ?? toFiniteCoord(row.origin_lat);
      const currentLng =
        toFiniteCoord(row.last_lng) ?? toFiniteCoord(row.origin_lng);
      const destLat = toFiniteCoord(row.dest_lat);
      const destLng = toFiniteCoord(row.dest_lng);

      res.status(200).json({
        success: true,
        tracking: {
          walkerFirstName: firstName,
          status: row.status,
          mode: row.mode || "walk",
          type: row.type === "walk_with_me" ? "walk_with_me" : "safe_walk",
          currentLocation:
            currentLat != null && currentLng != null
              ? { latitude: currentLat, longitude: currentLng }
              : null,
          destination:
            destLat != null && destLng != null
              ? { latitude: destLat, longitude: destLng }
              : null,
          plannedRoute,
          startedAt:
            row.started_at instanceof Date
              ? row.started_at.toISOString()
              : String(row.started_at),
          lastUpdatedAt:
            row.last_seen_at instanceof Date
              ? row.last_seen_at.toISOString()
              : row.last_seen_at
                ? String(row.last_seen_at)
                : null,
          endedAt:
            row.ended_at instanceof Date
              ? row.ended_at.toISOString()
              : row.ended_at
                ? String(row.ended_at)
                : null,
          expiresAt:
            row.expires_at instanceof Date
              ? row.expires_at.toISOString()
              : String(row.expires_at),
        },
      });
    } catch (err) {
      next(err);
    }
  },
);
