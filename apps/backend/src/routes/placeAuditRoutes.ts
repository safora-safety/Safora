import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import {
  AuthenticatedRequest,
  authMiddleware,
  optionalAuth,
} from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  checkinWriteRateLimiter,
  spatialReadRateLimiter,
} from "../middleware/rateLimiter";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";

const scoreSchema = z.coerce.number().int().min(1).max(5);

const createPlaceAuditSchema = z
  .object({
    latitude: z.coerce.number().min(-90).max(90),
    longitude: z.coerce.number().min(-180).max(180),
    lighting: scoreSchema,
    openness: scoreSchema,
    visibility: scoreSchema,
    crowd: scoreSchema,
    security: scoreSchema,
    walkpath: scoreSchema,
    publicTransport: scoreSchema.optional(),
    public_transport: scoreSchema.optional(),
    genderUsage: scoreSchema.optional(),
    gender_usage: scoreSchema.optional(),
    feeling: scoreSchema,
    note: z.string().trim().max(500).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.publicTransport == null && data.public_transport == null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["publicTransport"],
        message: "publicTransport score (1-5) is required",
      });
    }
    if (data.genderUsage == null && data.gender_usage == null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["genderUsage"],
        message: "genderUsage score (1-5) is required",
      });
    }
  })
  .transform(({ public_transport, gender_usage, ...rest }) => ({
    ...rest,
    publicTransport: (rest.publicTransport ?? public_transport) as number,
    genderUsage: (rest.genderUsage ?? gender_usage) as number,
  }));

function parseStrictCoords(
  rawLat: unknown,
  rawLng: unknown,
): { lat: number; lng: number } {
  const latStr = typeof rawLat === "string" ? rawLat.trim() : "";
  const lngStr = typeof rawLng === "string" ? rawLng.trim() : "";
  if (!latStr || !lngStr) {
    throw new AppError("Valid lat and lng query parameters are required", 400);
  }
  const lat = Number(latStr);
  const lng = Number(lngStr);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new AppError("Valid lat and lng query parameters are required", 400);
  }
  return { lat, lng };
}

function serializeAudit(r: any, includeUserId = false) {
  return {
    id: Number(r.id),
    ...(includeUserId
      ? { userId: r.user_id != null ? Number(r.user_id) : null }
      : {}),
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    lighting: Number(r.lighting),
    openness: Number(r.openness),
    visibility: Number(r.visibility),
    crowd: Number(r.crowd),
    security: Number(r.security),
    walkpath: Number(r.walkpath),
    publicTransport: Number(r.public_transport),
    genderUsage: Number(r.gender_usage),
    feeling: Number(r.feeling),
    overallScore: Number(r.overall_score),
    note: r.note || null,
    ...(r.distance_meters != null
      ? { distanceMeters: Number(r.distance_meters) }
      : {}),
    createdAt:
      r.created_at instanceof Date
        ? r.created_at.toISOString()
        : String(r.created_at),
  };
}

const router = Router();

/**
 * GET /api/place-audits/nearby?lat=&lng=&radius=
 * Returns individual SafetiPin-style 9-factor place safety audits within radius.
 */
router.get(
  "/nearby",
  optionalAuth as any,
  spatialReadRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { lat, lng } = parseStrictCoords(req.query.lat, req.query.lng);
      const rawRadius = Number(req.query.radius);
      const radius =
        Number.isFinite(rawRadius) && rawRadius > 0
          ? Math.min(25000, Math.max(100, rawRadius))
          : 2000;

      const result = await db.query(
        `SELECT id, user_id, lighting, openness, visibility, crowd, security,
                walkpath, public_transport, gender_usage, feeling, overall_score,
                note, created_at,
                ST_Y(location::geometry) AS latitude,
                ST_X(location::geometry) AS longitude,
                ROUND(ST_Distance(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography))::int AS distance_meters
         FROM place_audits
         WHERE ST_DWithin(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3)
         ORDER BY distance_meters ASC, created_at DESC
         LIMIT 100;`,
        [lat, lng, radius],
      );

      const callerRole = (req as any).user?.role;
      const isStaff = callerRole === "admin" || callerRole === "moderator";
      res.status(200).json({
        success: true,
        center: { lat, lng },
        radiusMeters: radius,
        count: result.rows.length,
        audits: result.rows.map((r: any) => serializeAudit(r, isStaff)),
      });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * GET /api/place-audits/summary?lat=&lng=&radius=
 * Returns aggregated average scores across the 9 SafetiPin safety factors.
 */
router.get(
  "/summary",
  optionalAuth as any,
  spatialReadRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { lat, lng } = parseStrictCoords(req.query.lat, req.query.lng);
      const rawRadius = Number(req.query.radius);
      const radius =
        Number.isFinite(rawRadius) && rawRadius > 0
          ? Math.min(25000, Math.max(100, rawRadius))
          : 1000;

      const result = await db.query(
        `SELECT COUNT(*)::int AS audit_count,
                ROUND(AVG(overall_score)::numeric, 2) AS avg_overall,
                ROUND(AVG(lighting)::numeric, 2) AS avg_lighting,
                ROUND(AVG(openness)::numeric, 2) AS avg_openness,
                ROUND(AVG(visibility)::numeric, 2) AS avg_visibility,
                ROUND(AVG(crowd)::numeric, 2) AS avg_crowd,
                ROUND(AVG(security)::numeric, 2) AS avg_security,
                ROUND(AVG(walkpath)::numeric, 2) AS avg_walkpath,
                ROUND(AVG(public_transport)::numeric, 2) AS avg_public_transport,
                ROUND(AVG(gender_usage)::numeric, 2) AS avg_gender_usage,
                ROUND(AVG(feeling)::numeric, 2) AS avg_feeling
         FROM place_audits
         WHERE ST_DWithin(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3);`,
        [lat, lng, radius],
      );

      const row = result.rows[0] || {};
      const auditCount = Number(row.audit_count || 0);
      const toNum = (v: unknown) => (v != null ? Number(v) : null);

      res.status(200).json({
        success: true,
        center: { lat, lng },
        radiusMeters: radius,
        summary: {
          auditCount,
          overallScore: toNum(row.avg_overall),
          factors: {
            lighting: toNum(row.avg_lighting),
            openness: toNum(row.avg_openness),
            visibility: toNum(row.avg_visibility),
            crowd: toNum(row.avg_crowd),
            security: toNum(row.avg_security),
            walkpath: toNum(row.avg_walkpath),
            publicTransport: toNum(row.avg_public_transport),
            genderUsage: toNum(row.avg_gender_usage),
            feeling: toNum(row.avg_feeling),
          },
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/place-audits
 * Submits a new 9-factor SafetiPin-style place safety audit (authenticated & rate-limited).
 */
router.post(
  "/",
  authMiddleware as any,
  checkinWriteRateLimiter,
  validateBody(createPlaceAuditSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const b = req.body;
      const sum =
        b.lighting +
        b.openness +
        b.visibility +
        b.crowd +
        b.security +
        b.walkpath +
        b.publicTransport +
        b.genderUsage +
        b.feeling;
      const overallScore = Number((sum / 9).toFixed(2));

      const result = await db.query(
        `INSERT INTO place_audits (
           user_id, location, lighting, openness, visibility, crowd, security,
           walkpath, public_transport, gender_usage, feeling, overall_score, note
         )
         VALUES (
           $1, ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography,
           $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
         )
         RETURNING id, user_id, lighting, openness, visibility, crowd, security,
                   walkpath, public_transport, gender_usage, feeling, overall_score,
                   note, created_at,
                   ST_Y(location::geometry) AS latitude,
                   ST_X(location::geometry) AS longitude;`,
        [
          req.user?.id ?? null,
          b.latitude,
          b.longitude,
          b.lighting,
          b.openness,
          b.visibility,
          b.crowd,
          b.security,
          b.walkpath,
          b.publicTransport,
          b.genderUsage,
          b.feeling,
          overallScore,
          b.note ?? null,
        ],
      );

      res.status(201).json({
        success: true,
        audit: serializeAudit(result.rows[0]),
      });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
