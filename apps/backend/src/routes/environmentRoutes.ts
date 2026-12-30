import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import {
  authMiddleware,
  optionalAuth,
  requireAdmin,
  AuthenticatedRequest,
} from "../middleware/auth";
import { validateBody } from "../middleware/validate";
import {
  adminOpsWriteRateLimiter,
  spatialReadRateLimiter,
} from "../middleware/rateLimiter";
import {
  ADVISORY_FCM_TOPIC,
  isWithinWeatherServiceBounds,
  WeatherService,
} from "../services/weatherService";
import { FirebaseService } from "../services/firebaseService";
import { db } from "../config/database";
import { AppError } from "../errors/AppError";

const PHONE_REGEX = /^[+()\d\s-]{7,30}$/;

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

function parseStrictCoordQuery(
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

function serializeAdvisory(r: any) {
  return {
    id: Number(r.id),
    source: r.source,
    externalId: r.external_id || null,
    event: r.event || null,
    severity: r.severity,
    urgency: r.urgency,
    headline: r.headline,
    description: r.description || null,
    centerLat: r.center_lat != null ? Number(r.center_lat) : null,
    centerLng: r.center_lng != null ? Number(r.center_lng) : null,
    radiusKm: r.radius_km != null ? Number(r.radius_km) : null,
    effectiveAt:
      r.effective_at instanceof Date
        ? r.effective_at.toISOString()
        : String(r.effective_at),
    expiresAt:
      r.expires_at instanceof Date
        ? r.expires_at.toISOString()
        : String(r.expires_at),
  };
}

function serializeSafeStop(r: any) {
  return {
    id: Number(r.id),
    name: r.name,
    category: r.category || null,
    address: r.address || null,
    phone: r.phone || null,
    openingHours: r.opening_hours || null,
    helpNote: r.help_note || null,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    ...(r.distance_meters != null
      ? { distanceMeters: Number(r.distance_meters) }
      : {}),
    isActive: r.is_active !== false,
    verifiedAt: r.verified_at ? new Date(r.verified_at).toISOString() : null,
    isVerifiedStop: true as const,
  };
}

const advisoryCreateSchema = z
  .object({
    headline: z.string().trim().min(5).max(240),
    description: z.string().trim().max(1000).optional().nullable(),
    event: z.string().trim().min(1).max(60).optional().default("manual_notice"),
    severity: z
      .enum(["minor", "moderate", "severe", "extreme"])
      .optional()
      .default("moderate"),
    urgency: z
      .enum(["past", "future", "expected", "immediate"])
      .optional()
      .default("expected"),
    centerLat: z.coerce.number().min(-90).max(90).optional().nullable(),
    centerLng: z.coerce.number().min(-180).max(180).optional().nullable(),
    radiusKm: z.coerce.number().positive().max(200).optional().nullable(),
    durationHours: z.coerce.number().min(1).max(168).optional().default(24),
  })
  .refine(
    (d) => (d.centerLat == null) === (d.centerLng == null),
    {
      message: "centerLat and centerLng must both be provided together",
      path: ["centerLat"],
    },
  )
  .refine(
    (d) => d.radiusKm == null || (d.centerLat != null && d.centerLng != null),
    {
      message: "centerLat and centerLng are required when radiusKm is specified",
      path: ["radiusKm"],
    },
  );

const safeStopCreateSchema = z.object({
  name: z.string().trim().min(2).max(150),
  category: z.string().trim().max(40).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  phone: z
    .string()
    .trim()
    .regex(PHONE_REGEX, "Invalid phone number format")
    .optional()
    .nullable(),
  openingHours: z.string().trim().max(120).optional().nullable(),
  helpNote: z.string().trim().max(300).optional().nullable(),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});

const safeStopPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    category: z.string().trim().max(40).optional().nullable(),
    address: z.string().trim().max(300).optional().nullable(),
    phone: z
      .string()
      .trim()
      .regex(PHONE_REGEX, "Invalid phone number format")
      .optional()
      .nullable(),
    openingHours: z.string().trim().max(120).optional().nullable(),
    helpNote: z.string().trim().max(300).optional().nullable(),
    latitude: z.coerce.number().min(-90).max(90).optional(),
    longitude: z.coerce.number().min(-180).max(180).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, {
    message: "At least one field must be provided",
  })
  .refine(
    (d) =>
      (d.latitude === undefined && d.longitude === undefined) ||
      (d.latitude !== undefined && d.longitude !== undefined),
    {
      message: "Both latitude and longitude must be provided together",
    },
  );

export const weatherRouter = Router();

weatherRouter.get(
  "/",
  optionalAuth as any,
  spatialReadRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { lat, lng } = parseStrictCoordQuery(req.query.lat, req.query.lng);
      if (!isWithinWeatherServiceBounds(lat, lng)) {
        throw new AppError(
          "Coordinates are outside the supported weather service region",
          400,
        );
      }
      const conditions = await WeatherService.getWeather(lat, lng);
      res.status(200).json({
        success: true,
        available: Boolean(conditions),
        weather: conditions,
      });
    } catch (err) {
      next(err);
    }
  },
);

export const advisoriesRouter = Router();

advisoriesRouter.get(
  "/",
  optionalAuth as any,
  spatialReadRateLimiter,
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await db.query(
        `SELECT id, source, external_id, event, severity, urgency, headline, description,
                center_lat, center_lng, radius_km, effective_at, expires_at
         FROM advisories
         WHERE expires_at > CURRENT_TIMESTAMP
         ORDER BY
           CASE severity
             WHEN 'extreme' THEN 4
             WHEN 'severe' THEN 3
             WHEN 'moderate' THEN 2
             ELSE 1
           END DESC,
           created_at DESC
         LIMIT 50;`,
      );
      res.status(200).json({
        success: true,
        advisories: result.rows.map(serializeAdvisory),
      });
    } catch (err) {
      next(err);
    }
  },
);

advisoriesRouter.post(
  "/",
  authMiddleware as any,
  requireAdmin as any,
  adminOpsWriteRateLimiter,
  validateBody(advisoryCreateSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const expiresAt = new Date(
        Date.now() + Number(req.body.durationHours) * 3600 * 1000,
      );
      const result = await db.query(
        `INSERT INTO advisories
           (source, event, severity, urgency, headline, description, center_lat, center_lng, radius_km, expires_at, created_by)
         VALUES ('manual', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, source, external_id, event, severity, urgency, headline, description, center_lat, center_lng, radius_km, effective_at, expires_at;`,
        [
          req.body.event,
          req.body.severity,
          req.body.urgency,
          req.body.headline,
          req.body.description ?? null,
          req.body.centerLat ?? null,
          req.body.centerLng ?? null,
          req.body.radiusKm ?? null,
          expiresAt,
          req.user?.id ?? null,
        ],
      );
      const advisory = serializeAdvisory(result.rows[0]);
      FirebaseService.sendTopicAlert(ADVISORY_FCM_TOPIC, {
        title: `Safety Advisory: ${(advisory.event || "advisory").replace(/_/g, " ")}`,
        body: advisory.headline,
        data: {
          type: "ADVISORY_ALERT",
          source: advisory.source,
          advisoryId: String(advisory.id),
          severity: advisory.severity,
        },
        priority:
          advisory.severity === "extreme" || advisory.severity === "severe"
            ? "high"
            : "normal",
      }).catch(() => {});
      await db
        .query(
          `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
           VALUES ($1, 'advisory_create', 'advisory', $2, $3::jsonb);`,
          [
            req.user?.id ?? null,
            advisory.id,
            JSON.stringify({
              actorRole: req.user?.role,
              severity: advisory.severity,
              source: advisory.source,
            }),
          ],
        )
        .catch((err: unknown) =>
          console.warn("[Advisory] Audit log write failed:", err),
        );
      res.status(201).json({ success: true, advisory });
    } catch (err) {
      next(err);
    }
  },
);

advisoriesRouter.delete(
  "/:id",
  authMiddleware as any,
  requireAdmin as any,
  adminOpsWriteRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const advisoryId = parsePosInt(req.params.id, "advisory ID");
      const del = await db.query(
        `DELETE FROM advisories WHERE id = $1 RETURNING id;`,
        [advisoryId],
      );
      if (del.rows.length === 0) throw new AppError("Advisory not found", 404);
      await db
        .query(
          `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
           VALUES ($1, 'advisory_delete', 'advisory', $2, $3::jsonb);`,
          [
            req.user?.id ?? null,
            advisoryId,
            JSON.stringify({ actorRole: req.user?.role }),
          ],
        )
        .catch((err: unknown) =>
          console.warn("[Advisory] Audit log write failed:", err),
        );
      res.status(200).json({ success: true, deleted: true });
    } catch (err) {
      next(err);
    }
  },
);

export const safePlacesRouter = Router();

interface OverpassSafePlace {
  id: number;
  type: string;
  name: string;
  phone: string | null;
  openingHours: string | null;
  latitude: number;
  longitude: number;
  distanceMeters: number;
  isVerifiedStop: false;
}

const OVERPASS_CACHE_TTL_MS = 30 * 60 * 1000;
const OVERPASS_NEG_CACHE_TTL_MS = 60 * 1000;
const OVERPASS_CACHE_MAX = 60;
const overpassCache = new Map<
  string,
  { expiresAt: number; places: Omit<OverpassSafePlace, "distanceMeters">[] }
>();
const inFlightOverpass = new Map<
  string,
  Promise<Omit<OverpassSafePlace, "distanceMeters">[]>
>();

function setOverpassCache(
  key: string,
  places: Omit<OverpassSafePlace, "distanceMeters">[],
  ttlMs: number,
): void {
  const now = Date.now();
  if (overpassCache.size >= OVERPASS_CACHE_MAX) {
    for (const [k, entry] of overpassCache) {
      if (entry.expiresAt <= now) {
        overpassCache.delete(k);
      }
    }
    while (overpassCache.size >= OVERPASS_CACHE_MAX) {
      const oldestKey = overpassCache.keys().next().value;
      if (oldestKey === undefined) break;
      overpassCache.delete(oldestKey);
    }
  }
  overpassCache.delete(key);
  overpassCache.set(key, {
    expiresAt: now + ttlMs,
    places,
  });
}

function makeOverpassId(elType: string | undefined, rawId: unknown): number {
  const numId = Number(rawId);
  const typeOffset = elType === "way" ? 1 : elType === "relation" ? 2 : 0;
  if (Number.isSafeInteger(numId) && numId > 0) {
    const combined = 1_000_000_000_000 + typeOffset * 100_000_000_000 + numId;
    if (Number.isSafeInteger(combined)) {
      return combined;
    }
  }
  const str = `${elType || "node"}:${String(rawId ?? "")}`;
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return 900_000_000 + (Math.abs(hash) % 100_000_000);
}

function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function classifyOverpassType(tags: Record<string, string>): string | null {
  const amenity = (tags.amenity || "").toLowerCase();
  if (amenity === "police") return "police";
  if (amenity === "hospital") return "hospital";
  if (amenity === "clinic" || amenity === "doctors") return "clinic";
  if (amenity === "pharmacy") return "pharmacy";
  if (amenity === "fire_station") return "fire_station";
  if (amenity === "fuel") return "fuel";
  if (
    tags.public_transport === "station" ||
    amenity === "bus_station" ||
    tags.railway === "station"
  ) {
    return "transit";
  }
  return null;
}

async function fetchOverpassSafePlaces(
  lat: number,
  lng: number,
  radiusMeters: number,
): Promise<OverpassSafePlace[]> {
  const cellRadius = Math.min(Math.max(1000, Math.round(radiusMeters)), 8000);
  const key = `${lat.toFixed(2)},${lng.toFixed(2)},${Math.round(cellRadius / 1000)}km`;
  const cached = overpassCache.get(key);
  let rawPlaces: Omit<OverpassSafePlace, "distanceMeters">[] | null =
    cached && cached.expiresAt > Date.now() ? cached.places : null;

  if (!rawPlaces) {
    let pending = inFlightOverpass.get(key);
    if (!pending) {
      pending = (async () => {
        const query = `[out:json][timeout:5];(
      nwr["amenity"~"^(police|hospital|clinic|pharmacy|fire_station|fuel|bus_station)$"](around:${cellRadius},${lat},${lng});
      nwr["railway"="station"](around:${cellRadius},${lat},${lng});
    );out center 80;`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        try {
          const response = await fetch("https://overpass-api.de/api/interpreter", {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              "User-Agent": "SaforaSafetyApp/2.0",
            },
            body: `data=${encodeURIComponent(query)}`,
            signal: controller.signal,
          });
          if (!response.ok) {
            setOverpassCache(key, [], OVERPASS_NEG_CACHE_TTL_MS);
            return [];
          }
          const json: any = await response.json();
          const elements: any[] = Array.isArray(json?.elements)
            ? json.elements
            : [];
          const collected: Omit<OverpassSafePlace, "distanceMeters">[] = [];

          for (const el of elements) {
            const tags: Record<string, string> = el?.tags || {};
            const type = classifyOverpassType(tags);
            if (!type) continue;
            const pLat = Number(el?.lat ?? el?.center?.lat);
            const pLng = Number(el?.lon ?? el?.center?.lon);
            if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;
            const name = (
              tags["name:en"] ||
              tags.name ||
              tags.brand ||
              `${type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`
            )
              .trim()
              .slice(0, 120);
            const phone =
              (tags.phone || tags["contact:phone"] || "").trim() || null;
            const openingHours = (tags.opening_hours || "").trim() || null;
            collected.push({
              id: makeOverpassId(el?.type, el?.id),
              type,
              name,
              phone,
              openingHours,
              latitude: pLat,
              longitude: pLng,
              isVerifiedStop: false,
            });
          }

          setOverpassCache(key, collected, OVERPASS_CACHE_TTL_MS);
          return collected;
        } catch {
          setOverpassCache(key, [], OVERPASS_NEG_CACHE_TTL_MS);
          return [];
        } finally {
          clearTimeout(timer);
          inFlightOverpass.delete(key);
        }
      })();
      inFlightOverpass.set(key, pending);
    }
    rawPlaces = await pending;
  }

  return rawPlaces
    .map((p) => ({
      ...p,
      distanceMeters: haversineMeters(lat, lng, p.latitude, p.longitude),
    }))
    .filter((p) => p.distanceMeters <= radiusMeters)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}

safePlacesRouter.get(
  "/nearby",
  optionalAuth as any,
  spatialReadRateLimiter,
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const { lat, lng } = parseStrictCoordQuery(req.query.lat, req.query.lng);
      const rawRadius = Number(req.query.radius);
      const radius =
        Number.isFinite(rawRadius) && rawRadius > 0
          ? Math.min(Math.max(100, rawRadius), 15000)
          : 5000;
      const includeInactive =
        String(req.query.includeInactive || "").toLowerCase() === "true" &&
        req.user?.role === "admin";

      const [placesRes, stopsRes] = await Promise.all([
        db.query(
          `SELECT id, type, name, phone, opening_hours,
                  ST_Y(location::geometry) AS latitude,
                  ST_X(location::geometry) AS longitude,
                  ROUND(ST_Distance(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography))::int AS distance_meters
           FROM safe_places
           WHERE ST_DWithin(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3)
           ORDER BY distance_meters ASC
           LIMIT 80;`,
          [lat, lng, radius],
        ),
        db.query(
          `SELECT id, name, category, address, phone, opening_hours, help_note, verified_at, is_active,
                  ST_Y(location::geometry) AS latitude,
                  ST_X(location::geometry) AS longitude,
                  ROUND(ST_Distance(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography))::int AS distance_meters
           FROM safe_stops
           WHERE ($4::boolean = TRUE OR is_active = TRUE)
             AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $3)
           ORDER BY is_active DESC, distance_meters ASC
           LIMIT 60;`,
          [lat, lng, radius, includeInactive],
        ),
      ]);

      const dbPlaces: OverpassSafePlace[] = placesRes.rows.map((r: any) => ({
        id: Number(r.id),
        type: r.type,
        name: r.name,
        phone: r.phone || null,
        openingHours: r.opening_hours || null,
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        distanceMeters: Number(r.distance_meters),
        isVerifiedStop: false as const,
      }));

      let mergedPlaces = dbPlaces;
      if (dbPlaces.length < 10) {
        const livePlaces = await fetchOverpassSafePlaces(lat, lng, radius);
        if (livePlaces.length > 0) {
          const extras = livePlaces.filter(
            (lp) =>
              !dbPlaces.some(
                (dp) =>
                  dp.type === lp.type &&
                  haversineMeters(
                    dp.latitude,
                    dp.longitude,
                    lp.latitude,
                    lp.longitude,
                  ) < 60,
              ),
          );
          mergedPlaces = [...dbPlaces, ...extras]
            .sort((a, b) => a.distanceMeters - b.distanceMeters)
            .slice(0, 80);
        }
      }

      res.status(200).json({
        success: true,
        places: mergedPlaces,
        safeStops: stopsRes.rows.map(serializeSafeStop),
      });
    } catch (err) {
      next(err);
    }
  },
);

safePlacesRouter.post(
  "/stops",
  authMiddleware as any,
  requireAdmin as any,
  adminOpsWriteRateLimiter,
  validateBody(safeStopCreateSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const result = await db.query(
        `INSERT INTO safe_stops
           (name, category, address, phone, opening_hours, help_note, verified_at, verified_by, location)
         VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, $7, ST_SetSRID(ST_MakePoint($9, $8), 4326)::geography)
         RETURNING id, name, category, address, phone, opening_hours, help_note, verified_at, is_active,
                   ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude;`,
        [
          req.body.name,
          req.body.category ?? null,
          req.body.address ?? null,
          req.body.phone ?? null,
          req.body.openingHours ?? null,
          req.body.helpNote ?? null,
          req.user?.id ?? null,
          req.body.latitude,
          req.body.longitude,
        ],
      );
      const safeStop = serializeSafeStop(result.rows[0]);
      await db
        .query(
          `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
           VALUES ($1, 'safe_stop_create', 'safe_stop', $2, $3::jsonb);`,
          [
            req.user?.id ?? null,
            safeStop.id,
            JSON.stringify({ actorRole: req.user?.role }),
          ],
        )
        .catch((err: unknown) =>
          console.warn("[SafeStop] Audit log write failed:", err),
        );
      res.status(201).json({ success: true, safeStop });
    } catch (err) {
      next(err);
    }
  },
);

safePlacesRouter.patch(
  "/stops/:id",
  authMiddleware as any,
  requireAdmin as any,
  adminOpsWriteRateLimiter,
  validateBody(safeStopPatchSchema),
  async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const stopId = parsePosInt(req.params.id, "safe stop ID");
      const fields: string[] = [];
      const values: any[] = [];
      const addField = (col: string, val: any) => {
        values.push(val);
        fields.push(`${col} = $${values.length}`);
      };

      if (req.body.name !== undefined) addField("name", req.body.name);
      if (req.body.category !== undefined) addField("category", req.body.category);
      if (req.body.address !== undefined) addField("address", req.body.address);
      if (req.body.phone !== undefined) addField("phone", req.body.phone);
      if (req.body.openingHours !== undefined)
        addField("opening_hours", req.body.openingHours);
      if (req.body.helpNote !== undefined)
        addField("help_note", req.body.helpNote);
      if (req.body.isActive !== undefined)
        addField("is_active", req.body.isActive);
      if (req.body.latitude !== undefined && req.body.longitude !== undefined) {
        values.push(req.body.longitude);
        const lngIdx = values.length;
        values.push(req.body.latitude);
        const latIdx = values.length;
        fields.push(
          `location = ST_SetSRID(ST_MakePoint($${lngIdx}::double precision, $${latIdx}::double precision), 4326)::geography`,
        );
      }

      fields.push("updated_at = CURRENT_TIMESTAMP");
      values.push(stopId);

      const result = await db.query(
        `UPDATE safe_stops
         SET ${fields.join(", ")}
         WHERE id = $${values.length}
         RETURNING id, name, category, address, phone, opening_hours, help_note, verified_at, is_active,
                   ST_Y(location::geometry) AS latitude, ST_X(location::geometry) AS longitude;`,
        values,
      );
      if (result.rows.length === 0) {
        throw new AppError("Safe stop not found", 404);
      }
      const safeStop = serializeSafeStop(result.rows[0]);
      await db
        .query(
          `INSERT INTO staff_audit_log (actor_id, action, target_type, target_id, metadata)
           VALUES ($1, 'safe_stop_update', 'safe_stop', $2, $3::jsonb);`,
          [
            req.user?.id ?? null,
            safeStop.id,
            JSON.stringify({
              actorRole: req.user?.role,
              isActive: safeStop.isActive,
            }),
          ],
        )
        .catch((err: unknown) =>
          console.warn("[SafeStop] Audit log write failed:", err),
        );
      res.status(200).json({ success: true, safeStop });
    } catch (err) {
      next(err);
    }
  },
);
