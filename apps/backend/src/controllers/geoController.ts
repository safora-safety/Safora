import { Request, Response, NextFunction } from "express";
import { AppError } from "../errors/AppError";
import { MemoryCache } from "../utils/cache";

const REVERSE_CACHE_TTL_SECONDS = 30 * 60; // 30 minutes
const SEARCH_CACHE_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const MAPTILER_TIMEOUT_MS = 5000;

interface MapTilerFeature {
  id?: string;
  text?: string;
  place_name?: string;
  center?: [number, number];
}

interface MapTilerResponse {
  features?: MapTilerFeature[];
}

export interface GeoSearchResult {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

function parseCoordParam(
  raw: unknown,
  min: number,
  max: number,
  name: string,
): number {
  if (raw === undefined || raw === null || raw === "") {
    throw new AppError(`Query parameter '${name}' is required`, 400);
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new AppError(
      `Query parameter '${name}' must be a valid number between ${min} and ${max}`,
      400,
    );
  }
  return num;
}

async function fetchMapTilerJson(
  url: string,
): Promise<MapTilerResponse | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MAPTILER_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as MapTilerResponse;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function reverseGeocode(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const lat = parseCoordParam(req.query.lat, -90, 90, "lat");
    const lng = parseCoordParam(req.query.lng, -180, 180, "lng");

    // Round to 3 decimals (~100m grid) for cache hits
    const cacheKey = `geo_rev_${lat.toFixed(3)}_${lng.toFixed(3)}`;
    const cached = MemoryCache.get<{
      address: string | null;
      provider: "maptiler" | "none";
    }>(cacheKey);
    if (cached) {
      res.status(200).json({ success: true, ...cached });
      return;
    }

    const apiKey = (process.env.MAPTILER_API_KEY || "").trim();
    if (!apiKey) {
      res.status(200).json({
        success: true,
        address: null,
        provider: "none",
      });
      return;
    }

    const url = `https://api.maptiler.com/geocoding/${encodeURIComponent(String(lng))},${encodeURIComponent(String(lat))}.json?key=${encodeURIComponent(apiKey)}&limit=1`;
    const data = await fetchMapTilerJson(url);
    const topFeature = data?.features?.[0];

    if (!topFeature?.place_name) {
      res.status(200).json({
        success: true,
        address: null,
        provider: "none",
      });
      return;
    }

    const payload = {
      address: topFeature.place_name,
      provider: "maptiler" as const,
    };
    MemoryCache.set(cacheKey, payload, REVERSE_CACHE_TTL_SECONDS);

    res.status(200).json({ success: true, ...payload });
  } catch (err) {
    next(err);
  }
}

export async function searchGeocode(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawQ = req.query.q;
    const q = typeof rawQ === "string" ? rawQ.trim() : "";
    if (q.length < 2 || q.length > 120) {
      throw new AppError(
        "Query parameter 'q' must be between 2 and 120 characters",
        400,
      );
    }

    const hasLat =
      req.query.lat !== undefined &&
      req.query.lat !== null &&
      req.query.lat !== "";
    const hasLng =
      req.query.lng !== undefined &&
      req.query.lng !== null &&
      req.query.lng !== "";

    let lat: number | undefined;
    let lng: number | undefined;
    if (hasLat || hasLng) {
      lat = parseCoordParam(req.query.lat, -90, 90, "lat");
      lng = parseCoordParam(req.query.lng, -180, 180, "lng");
    }

    // Round proximity to 2 decimals (~1km grid) for cache hits
    const proxKey =
      lat !== undefined && lng !== undefined
        ? `${lat.toFixed(2)}_${lng.toFixed(2)}`
        : "none";
    const cacheKey = `geo_search_${q.toLowerCase()}_${proxKey}`;
    const cached = MemoryCache.get<{
      results: GeoSearchResult[];
      provider: "maptiler" | "none";
    }>(cacheKey);
    if (cached) {
      res.status(200).json({ success: true, ...cached });
      return;
    }

    const apiKey = (process.env.MAPTILER_API_KEY || "").trim();
    if (!apiKey) {
      res.status(200).json({
        success: true,
        results: [],
        provider: "none",
      });
      return;
    }

    const proximityParam =
      lat !== undefined && lng !== undefined
        ? `&proximity=${encodeURIComponent(String(lng))},${encodeURIComponent(String(lat))}`
        : "";
    const url = `https://api.maptiler.com/geocoding/${encodeURIComponent(q)}.json?key=${encodeURIComponent(apiKey)}&country=in${proximityParam}`;

    const data = await fetchMapTilerJson(url);
    if (!data || !Array.isArray(data.features)) {
      res.status(200).json({
        success: true,
        results: [],
        provider: "none",
      });
      return;
    }

    const results: GeoSearchResult[] = data.features
      .filter(
        (f): f is MapTilerFeature & { center: [number, number] } =>
          Array.isArray(f.center) &&
          f.center.length >= 2 &&
          Number.isFinite(f.center[0]) &&
          Number.isFinite(f.center[1]),
      )
      .map((f, idx) => ({
        id: f.id || `mt_${idx}`,
        name: f.text || f.place_name || q,
        address: f.place_name || f.text || "",
        latitude: f.center[1],
        longitude: f.center[0],
      }));

    const payload = {
      results,
      provider: "maptiler" as const,
    };
    MemoryCache.set(cacheKey, payload, SEARCH_CACHE_TTL_SECONDS);

    res.status(200).json({ success: true, ...payload });
  } catch (err) {
    next(err);
  }
}
