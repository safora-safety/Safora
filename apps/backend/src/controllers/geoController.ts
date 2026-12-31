import { Request, Response, NextFunction } from "express";
import fs from "fs";
import path from "path";
import { AppError } from "../errors/AppError";
import { MemoryCache } from "../utils/cache";
import { db } from "../config/database";

const REVERSE_CACHE_TTL_SECONDS = 30 * 60; // 30 minutes
const SEARCH_CACHE_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const UPSTREAM_TIMEOUT_MS = 4500;
const SEARCH_DEADLINE_MS = 6500;
let lastNominatimReverseMs = 0;

// Approximate bounding boxes (minLon, minLat, maxLon, maxLat)
const BBOX_UTTARAKHAND = "77.5,28.7,81.1,31.5";
const BBOX_INDIA = "68.1,6.7,97.4,35.7";
const DEHRADUN_CENTER = { lat: 30.3165, lng: 78.0322 };

interface CuratedPlace {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  aliases?: string[];
}

interface MapTilerFeature {
  id?: string;
  text?: string;
  place_name?: string;
  place_type?: string[];
  center?: [number, number];
  context?: Array<{ id?: string; text?: string }>;
}

interface MapTilerResponse {
  features?: MapTilerFeature[];
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    name?: string;
    street?: string;
    housenumber?: string;
    locality?: string;
    city?: string;
    county?: string;
    district?: string;
    state?: string;
    country?: string;
    countrycode?: string;
    type?: string;
  };
}

function getGeoTier(lat: number, lng: number, state?: string, countrycode?: string): number {
  const s = (state || "").toLowerCase();
  const cc = (countrycode || "").toLowerCase();
  // Tier 0: Dehradun metro
  if (lat >= 30.15 && lat <= 30.46 && lng >= 77.85 && lng <= 78.22) return 0;
  // Tier 1: Uttarakhand
  if (
    s.includes("uttarakhand") ||
    s.includes("uttaranchal") ||
    (lat >= 28.7 && lat <= 31.5 && lng >= 77.5 && lng <= 81.1 && (cc === "" || cc === "in"))
  ) {
    return 1;
  }
  // Tier 2: India
  if (
    cc === "in" ||
    (lat >= 6.7 && lat <= 35.7 && lng >= 68.1 && lng <= 97.4 && cc === "")
  ) {
    return 2;
  }
  // Tier 3: Worldwide
  return 3;
}

function rankByTierAndDistance(
  items: GeoSearchResult[],
  lat?: number,
  lng?: number,
): GeoSearchResult[] {
  const refLat = lat ?? DEHRADUN_CENTER.lat;
  const refLng = lng ?? DEHRADUN_CENTER.lng;
  const curated = items.filter((i) => i.source === "curated");
  const rest = items.filter((i) => i.source !== "curated");

  const scored = rest.map((item) => {
    const tier = getGeoTier(
      item.latitude,
      item.longitude,
      item.address,
      (item as any)._cc,
    );
    const dist = haversineMeters(refLat, refLng, item.latitude, item.longitude);
    return { item, tier, dist };
  });

  scored.sort((a, b) => a.tier - b.tier || a.dist - b.dist);
  return [...curated, ...scored.map((s) => s.item)];
}

export interface GeoSearchResult {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  source?: "curated" | "photon" | "maptiler" | "safe_places";
}

const ABBREVIATION_MAP: Record<string, string> = {
  rd: "road",
  st: "street",
  hosp: "hospital",
  clg: "college",
  univ: "university",
  uni: "university",
  stn: "station",
  rly: "railway",
  mkt: "market",
  chwk: "chowk",
  nr: "near",
  opp: "opposite",
  sec: "sector",
  ext: "extension",
  apt: "apartment",
  apts: "apartments",
  gov: "government",
  govt: "government",
};

function normalizeSearchQuery(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[.,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned
    .split(" ")
    .map((tok) =>
      Object.prototype.hasOwnProperty.call(ABBREVIATION_MAP, tok)
        ? ABBREVIATION_MAP[tok]
        : tok,
    )
    .join(" ");
}

function detectSafePlaceCategory(
  normalizedQuery: string,
): "police" | "hospital" | "clinic" | "pharmacy" | "shop_24h" | null {
  const q = normalizedQuery;
  if (/\b(police|thana|chowki|pcr)\b/.test(q)) return "police";
  if (/\b(hospital|emergency)\b/.test(q)) return "hospital";
  if (/\b(clinic|doctor)\b/.test(q)) return "clinic";
  if (/\b(pharmacy|chemist|medical|medicine)\b/.test(q)) return "pharmacy";
  if (/\b(24h|24x7|24\s*hour)\b/.test(q)) return "shop_24h";
  return null;
}

async function querySafePlacesByCategory(
  category: "police" | "hospital" | "clinic" | "pharmacy" | "shop_24h",
  lat?: number,
  lng?: number,
): Promise<GeoSearchResult[]> {
  const refLat = lat ?? DEHRADUN_CENTER.lat;
  const refLng = lng ?? DEHRADUN_CENTER.lng;
  try {
    const res = await db.query(
      `SELECT id, type, name, opening_hours,
              ST_Y(location::geometry) AS latitude,
              ST_X(location::geometry) AS longitude,
              ROUND(ST_Distance(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography))::int AS distance_meters
       FROM safe_places
       WHERE type = $3
         AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, 15000)
       ORDER BY distance_meters ASC
       LIMIT 6;`,
      [refLat, refLng, category],
    );
    return (res.rows || []).map((r: any) => ({
      id: `sp_${r.id}`,
      name: String(r.name),
      address: `${String(r.type).replace("_", " ").toUpperCase()} • Dehradun${
        r.opening_hours ? ` • ${r.opening_hours}` : ""
      }`,
      latitude: Number(r.latitude),
      longitude: Number(r.longitude),
      source: "safe_places" as const,
    }));
  } catch {
    // Soft-fail if DB table is empty or unavailable in offline/unit tests
    return [];
  }
}

// Load curated Dehradun places once at module load
let curatedPlaces: CuratedPlace[] = [];
try {
  const candidates = [
    path.join(__dirname, "../data/dehradunPlaces.json"),
    path.resolve(process.cwd(), "apps/backend/src/data/dehradunPlaces.json"),
    path.resolve(process.cwd(), "src/data/dehradunPlaces.json"),
  ];
  const filePath = candidates.find((p) => fs.existsSync(p));
  if (filePath) {
    curatedPlaces = JSON.parse(fs.readFileSync(filePath, "utf8"));
  }
} catch (err) {
  console.warn("[Geo] Failed to load curated Dehradun places:", err);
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

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return (
    R * 2 * Math.atan2(Math.sqrt(Math.max(0, a)), Math.sqrt(Math.max(0, 1 - a)))
  );
}

function simpleEditDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array(b.length + 1).fill(0),
  );
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
    }
  }
  return dp[a.length][b.length];
}

export function matchCuratedPlaces(
  query: string,
  lat?: number,
  lng?: number,
): GeoSearchResult[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  // Only include Dehradun curated places if near Dehradun (<= 100 km) or no coords supplied
  if (
    lat !== undefined &&
    lng !== undefined &&
    haversineMeters(lat, lng, DEHRADUN_CENTER.lat, DEHRADUN_CENTER.lng) > 100000
  ) {
    return [];
  }

  const scored: Array<{ place: CuratedPlace; score: number; dist: number }> = [];
  for (const p of curatedPlaces) {
    const nameLower = p.name.toLowerCase();
    const addrLower = p.address.toLowerCase();
    const aliases = (p.aliases || []).map((a) => a.toLowerCase());
    let score = 0;

    if (nameLower.startsWith(q) || aliases.some((a) => a.startsWith(q))) {
      score = 100;
    } else if (nameLower.includes(q) || aliases.some((a) => a.includes(q))) {
      score = 80;
    } else if (addrLower.includes(q)) {
      score = 50;
    } else if (q.length >= 4) {
      // Lightweight fuzzy match against aliases and name words (handles typos like "ghantagar" / "rajpur rd")
      const tokens = [
        ...aliases,
        ...nameLower.split(/[\s(),/&-]+/).filter((t) => t.length >= 3),
      ];
      for (const tok of tokens) {
        if (simpleEditDistance(q, tok) <= (q.length >= 6 ? 2 : 1)) {
          score = 65;
          break;
        }
      }
    }

    if (score > 0) {
      const dist =
        lat !== undefined && lng !== undefined
          ? haversineMeters(lat, lng, p.lat, p.lng)
          : 0;
      scored.push({ place: p, score, dist });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.dist - b.dist);
  return scored.slice(0, 6).map(({ place }) => ({
    id: place.id,
    name: place.name,
    address: place.address,
    latitude: place.lat,
    longitude: place.lng,
    source: "curated",
  }));
}

async function fetchJsonWithTimeout<T>(url: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "SAFORA-Safety-Backend/2.0",
      },
    });
    if (!response.ok) {
      console.warn(`[Geo] Upstream HTTP ${response.status} for ${new URL(url).hostname}`);
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function validateHttpsStyleUrl(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  return trimmed.startsWith("https://") ? trimmed : fallback;
}

async function fetchPhotonBbox(
  q: string,
  lat: number | undefined,
  lng: number | undefined,
  bbox?: string,
): Promise<GeoSearchResult[] | null> {
  const params = new URLSearchParams({
    q,
    lang: "en",
    limit: "8",
  });
  if (lat !== undefined && lng !== undefined) {
    params.set("lat", String(lat));
    params.set("lon", String(lng));
    params.set("zoom", "12");
    params.set("location_bias_scale", "0.15");
  }
  if (bbox) {
    params.set("bbox", bbox);
  }

  const data = await fetchJsonWithTimeout<{ features?: PhotonFeature[] }>(
    `https://photon.komoot.io/api/?${params.toString()}`,
  );
  if (!data || !Array.isArray(data.features)) return null;

  return data.features
    .map((f, idx): GeoSearchResult | null => {
      const coords = f.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return null;
      const pLng = Number(coords[0]);
      const pLat = Number(coords[1]);
      if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) return null;
      const p = f.properties || {};
      const name = p.name || p.street || p.city || q;
      const isIndia = (p.countrycode || "").toLowerCase() === "in";
      const address =
        [
          p.name && p.name !== name ? p.name : null,
          p.street && p.street !== name ? p.street : null,
          p.district || p.county || p.city,
          p.state,
          !isIndia && p.country ? p.country : null,
        ]
          .filter(Boolean)
          .join(", ") || name;
      return {
        id: `ph_${p.osm_id ?? idx}_${pLat.toFixed(4)}`,
        name,
        address,
        latitude: pLat,
        longitude: pLng,
        source: "photon",
        _cc: p.countrycode || "",
      } as GeoSearchResult;
    })
    .filter((item): item is GeoSearchResult => item !== null);
}

function mergeDedup(
  existing: GeoSearchResult[],
  incoming: GeoSearchResult[],
): GeoSearchResult[] {
  const out = [...existing];
  for (const item of incoming) {
    const norm = item.name.trim().toLowerCase();
    const isDup = out.some(
      (e) =>
        e.name.trim().toLowerCase() === norm &&
        haversineMeters(e.latitude, e.longitude, item.latitude, item.longitude) <
          150,
    );
    if (!isDup) {
      out.push(item);
    }
  }
  return out;
}

/**
 * GET /api/geo/config — Remote-configurable OpenFreeMap style URLs (MAP-1)
 */
export function getMapConfig(_req: Request, res: Response): void {
  res.status(200).json({
    success: true,
    styleUrl: validateHttpsStyleUrl(
      process.env.MAP_STYLE_URL,
      "https://tiles.openfreemap.org/styles/positron",
    ),
    darkStyleUrl: validateHttpsStyleUrl(
      process.env.MAP_DARK_STYLE_URL,
      "https://tiles.openfreemap.org/styles/dark",
    ),
    satelliteUrl:
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution:
      "OpenFreeMap © OpenMapTiles · Data from OpenStreetMap · Imagery © Esri",
  });
}

interface NominatimReverseResponse {
  name?: string;
  display_name?: string;
  address?: {
    amenity?: string;
    shop?: string;
    building?: string;
    tourism?: string;
    road?: string;
    neighbourhood?: string;
    suburb?: string;
    city_district?: string;
    village?: string;
    town?: string;
    city?: string;
    county?: string;
  };
}

function buildReverseFromNominatim(data: NominatimReverseResponse | null): ReverseGeocodePayload | null {
  if (!data) return null;
  const a = data.address || {};
  const poi = (data.name || a.amenity || a.shop || a.tourism || a.building || "").trim();
  const road = (a.road || "").trim();
  const locality = (a.neighbourhood || a.suburb || a.city_district || a.village || "").trim();
  const city = (a.city || a.town || a.county || "").trim();

  const hasDistinctPoi = poi.length > 0 && poi.toLowerCase() !== road.toLowerCase();
  const placeName = hasDistinctPoi ? poi : locality || road || city || null;
  const secondary = [locality, city].find(
    (s) => s.length > 0 && s.toLowerCase() !== (placeName || "").toLowerCase(),
  );
  const address =
    placeName && secondary
      ? `${placeName}, ${secondary}`
      : placeName || (data.display_name || "").split(",").slice(0, 2).map((s) => s.trim()).filter(Boolean).join(", ") || null;

  if (!address && !placeName) return null;
  return {
    address,
    placeName,
    road: road || null,
    locality: locality || secondary || null,
    city: city || null,
    provider: "nominatim",
  };
}

interface ReverseGeocodePayload {
  address: string | null;
  placeName?: string | null;
  road?: string | null;
  locality?: string | null;
  city?: string | null;
  provider: "maptiler" | "photon" | "nominatim" | "none";
}

function buildReverseFromPhoton(props: PhotonFeature["properties"]): ReverseGeocodePayload | null {
  if (!props) return null;
  const rawName = (props.name || "").trim();
  const road = (props.street || "").trim();
  const locality = (props.locality || props.district || "").trim();
  const city = (props.city || props.county || "").trim();

  // Prefer actual POI/building/place name over bare street name
  const hasDistinctName =
    rawName.length > 0 && rawName.toLowerCase() !== road.toLowerCase();
  const placeName = hasDistinctName ? rawName : locality || road || city || null;

  const secondary = [locality, city].find(
    (s) => s.length > 0 && s.toLowerCase() !== (placeName || "").toLowerCase(),
  );
  const fullParts: string[] = [];
  for (const part of [hasDistinctName ? rawName : "", road, locality, city]) {
    if (part && !fullParts.some((p) => p.toLowerCase() === part.toLowerCase())) {
      fullParts.push(part);
    }
  }
  const address =
    placeName && secondary
      ? `${placeName}, ${secondary}`
      : fullParts.slice(0, 2).join(", ") || placeName;

  if (!address && !placeName) return null;
  return {
    address: address || null,
    placeName,
    road: road || null,
    locality: locality || secondary || null,
    city: city || null,
    provider: "photon",
  };
}

function buildReverseFromMapTiler(feature: MapTilerFeature): ReverseGeocodePayload | null {
  if (!feature?.place_name) return null;
  const primary = (feature.text || "").trim();
  const ctx = Array.isArray(feature.context) ? feature.context : [];
  const locality =
    ctx.find((c) => /^(neighbourhood|locality|suburb|place)/i.test(c.id || ""))?.text?.trim() || "";
  const city =
    ctx.find((c) => /^(municipality|city|county|region)/i.test(c.id || ""))?.text?.trim() || "";
  const types = Array.isArray(feature.place_type) ? feature.place_type : [];
  const isBareRoad =
    types.length > 0 && types.every((t) => t === "street" || t === "road" || t === "address");
  const secondary = [locality, city].find(
    (s) => s.length > 0 && s.toLowerCase() !== primary.toLowerCase(),
  );
  const address =
    primary && secondary
      ? `${primary}, ${secondary}`
      : feature.place_name;
  return {
    address,
    placeName: primary || null,
    road: isBareRoad ? primary || null : null,
    locality: locality || city || null,
    city: city || null,
    provider: "maptiler",
  };
}

export async function reverseGeocode(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const lat = parseCoordParam(req.query.lat, -90, 90, "lat");
    const lng = parseCoordParam(req.query.lng, -180, 180, "lng");

    // 4-decimal cache cell (~11m) prevents adjacent buildings/shops sharing one road name
    const cacheKey = `geo_rev_v2_${lat.toFixed(4)}_${lng.toFixed(4)}`;
    const cached = MemoryCache.get<ReverseGeocodePayload>(cacheKey);
    if (cached) {
      res.status(200).json({ success: true, ...cached });
      return;
    }

    let result: ReverseGeocodePayload | null = null;
    let mapTilerIsBareRoad = false;

    const apiKey = (process.env.MAPTILER_API_KEY || "").trim();
    if (apiKey) {
      const url = `https://api.maptiler.com/geocoding/${encodeURIComponent(String(lng))},${encodeURIComponent(String(lat))}.json?key=${encodeURIComponent(apiKey)}&limit=1`;
      const data = await fetchJsonWithTimeout<MapTilerResponse>(url);
      const topFeature = data?.features?.[0];
      if (topFeature) {
        result = buildReverseFromMapTiler(topFeature);
        const types = Array.isArray(topFeature.place_type) ? topFeature.place_type : [];
        mapTilerIsBareRoad =
          types.length > 0 && types.every((t) => t === "street" || t === "road" || t === "address");
      }
    }

    // Fallback or enrich with Photon reverse when MapTiler is missing, empty, or returned only a road
    if (!result || mapTilerIsBareRoad) {
      const photonUrl = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&limit=1`;
      const photonData = await fetchJsonWithTimeout<{ features?: PhotonFeature[] }>(photonUrl);
      const photonPayload = buildReverseFromPhoton(photonData?.features?.[0]?.properties);
      if (photonPayload) {
        const photonHasPlace =
          Boolean(photonPayload.placeName) &&
          photonPayload.placeName?.toLowerCase() !== photonPayload.road?.toLowerCase();
        if (!result || photonHasPlace) {
          result = photonPayload;
        } else if (result && !result.locality && photonPayload.locality) {
          result = {
            ...result,
            locality: photonPayload.locality,
            address: result.placeName
              ? `${result.placeName}, ${photonPayload.locality}`
              : result.address,
          };
        }
      }
    }

    // 3. Final fallback: OSM Nominatim (strict 1 req/sec policy throttle) when MapTiler & Photon miss or only yield a road
    const resultIsBareRoad =
      !result ||
      (Boolean(result.road) &&
        result.placeName?.toLowerCase() === result.road?.toLowerCase());
    if (resultIsBareRoad && Date.now() - lastNominatimReverseMs >= 1100) {
      lastNominatimReverseMs = Date.now();
      const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&zoom=18&addressdetails=1`;
      const nomData = await fetchJsonWithTimeout<NominatimReverseResponse>(nomUrl);
      const nomPayload = buildReverseFromNominatim(nomData);
      if (nomPayload) {
        const nomHasPlace =
          Boolean(nomPayload.placeName) &&
          nomPayload.placeName?.toLowerCase() !== nomPayload.road?.toLowerCase();
        if (!result || nomHasPlace || (!result.locality && nomPayload.locality)) {
          result = nomPayload;
        }
      }
    }

    const payload: ReverseGeocodePayload = result ?? {
      address: null,
      provider: "none",
    };
    if (payload.address) {
      MemoryCache.set(cacheKey, payload, REVERSE_CACHE_TTL_SECONDS);
    }

    res.status(200).json({ success: true, ...payload });
  } catch (err) {
    next(err);
  }
}

/**
 * MAP-3 Search v2:
 * 1. Curated local Dehradun places (prefix, substring, alias, fuzzy typo)
 * 2. Tiered Photon bboxes (Dehradun -> Uttarakhand -> India -> Worldwide)
 * 3. Server-side MapTiler fallback if Photon fails
 * 4. 24-hour cache by normalized query + ~1km cell
 */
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

    const normalizedQ = normalizeSearchQuery(q);
    if (!normalizedQ) {
      res.status(200).json({ success: true, results: [], provider: "none" });
      return;
    }
    const searchQuery = normalizedQ;
    const proxKey =
      lat !== undefined && lng !== undefined
        ? `${lat.toFixed(2)}_${lng.toFixed(2)}`
        : "none";
    const cacheKey = `geo_search_v3_${normalizedQ}_${proxKey}`;
    const cached = MemoryCache.get<{
      results: GeoSearchResult[];
      provider: string;
    }>(cacheKey);
    if (cached) {
      res.status(200).json({ success: true, ...cached });
      return;
    }

    // 1. Curated Dehradun places first (using normalized abbreviation-expanded query)
    let results: GeoSearchResult[] = matchCuratedPlaces(searchQuery, lat, lng);
    let provider: string = results.length > 0 ? "curated" : "none";

    // 1b. Category-intent lookup against PostGIS safe_places (instant, free, exact distance)
    const intentCategory = detectSafePlaceCategory(normalizedQ);
    if (
      intentCategory &&
      (lat === undefined ||
        lng === undefined ||
        haversineMeters(lat, lng, DEHRADUN_CENTER.lat, DEHRADUN_CENTER.lng) <=
          100_000)
    ) {
      const safePlaceHits = await querySafePlacesByCategory(
        intentCategory,
        lat,
        lng,
      );
      if (safePlaceHits.length > 0) {
        results = mergeDedup(results, safePlaceHits);
        provider = provider === "none" ? "safe_places" : `${provider}+safe_places`;
      }
    }

    // 2. Tiered Photon search: Uttarakhand first -> India second -> Worldwide only if still empty
    let photonFailed = false;
    const deadlineMs = Date.now() + SEARCH_DEADLINE_MS;
    const regionalTiers: Array<{ bbox?: string; allowGlobal: boolean }> = [
      { bbox: BBOX_UTTARAKHAND, allowGlobal: false },
      { bbox: BBOX_INDIA, allowGlobal: false },
      { bbox: undefined, allowGlobal: true },
    ];
    for (const tier of regionalTiers) {
      if (Date.now() >= deadlineMs) break;
      // Only fall back to worldwide search if Dehradun/Uttarakhand/India returned ZERO matches
      if (tier.allowGlobal && results.length > 0) break;
      // Stop widening once Uttarakhand already gave >= 4 solid matches
      if (tier.bbox === BBOX_INDIA && results.length >= 4) break;
      const tierRes = await fetchPhotonBbox(searchQuery, lat, lng, tier.bbox);
      if (tierRes === null) {
        photonFailed = true;
        break;
      }
      if (tierRes.length > 0) {
        const filtered = tier.allowGlobal
          ? tierRes
          : tierRes.filter((item) => {
              const t = getGeoTier(
                item.latitude,
                item.longitude,
                item.address,
                (item as any)._cc,
              );
              return tier.bbox === BBOX_UTTARAKHAND ? t <= 1 : t <= 2;
            });
        if (filtered.length > 0) {
          results = mergeDedup(results, filtered);
          if (provider === "none") {
            provider = "photon";
          } else if (!provider.includes("photon")) {
            provider = `${provider}+photon`;
          }
        }
      }
    }

    // 3. Smart server-side MapTiler blend when Photon failed OR regional matches are sparse (< 3)
    const regionalCount = results.filter(
      (r) =>
        getGeoTier(r.latitude, r.longitude, r.address, (r as any)._cc) <= 2,
    ).length;
    if (
      (photonFailed || regionalCount < 3) &&
      process.env.MAPTILER_API_KEY &&
      Date.now() < deadlineMs + 1500
    ) {
      const apiKey = process.env.MAPTILER_API_KEY.trim();
      const proximityParam =
        lat !== undefined && lng !== undefined
          ? `&proximity=${encodeURIComponent(String(lng))},${encodeURIComponent(String(lat))}`
          : "";
      const url = `https://api.maptiler.com/geocoding/${encodeURIComponent(searchQuery)}.json?key=${encodeURIComponent(apiKey)}&country=in${proximityParam}`;
      const data = await fetchJsonWithTimeout<MapTilerResponse>(url);
      if (data && Array.isArray(data.features)) {
        const mtResults: GeoSearchResult[] = data.features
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
            source: "maptiler",
          }));
        if (mtResults.length > 0) {
          results = mergeDedup(results, mtResults);
          if (provider === "none") {
            provider = "maptiler";
          } else if (!provider.includes("maptiler")) {
            provider = `${provider}+maptiler`;
          }
        }
      }
    }

    const ranked = rankByTierAndDistance(results, lat, lng).map(
      ({ id, name, address, latitude, longitude, source }) => ({
        id,
        name,
        address,
        latitude,
        longitude,
        source,
      }),
    );

    const payload = {
      results: ranked.slice(0, 12),
      provider,
    };
    // Never cache transient upstream failures for 24 hours
    if (!photonFailed || provider.includes("maptiler")) {
      MemoryCache.set(cacheKey, payload, SEARCH_CACHE_TTL_SECONDS);
    }

    res.status(200).json({ success: true, ...payload });
  } catch (err) {
    next(err);
  }
}
