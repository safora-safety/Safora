import {
  Coordinates,
  ComputedRoute,
  RouteMode,
  RouteResponse,
  RouteStep,
} from "@safora/shared-types";
import { db } from "../config/database";
import { MemoryCache } from "../utils/cache";
import {
  computeCategoryRecencyDecay,
  computeConfirmMultiplier,
} from "./reportService";
import {
  getSeismicZoneMultiplier,
  WeatherService,
} from "./weatherService";

const ROUTE_CACHE_TTL_SECONDS = 10 * 60; // 10 minutes
const ROUTER_TIMEOUT_MS = 4000;
const ROUTE_DEADLINE_MS = 9500;
const HAZARD_RADIUS_METERS = 40;
const SAMPLE_SPACING_METERS = 50;
const SAFEST_MAX_DURATION_RATIO = 1.3;
const ORS_MAX_ALT_DISTANCE_M = 85000;

export interface RouteRequestInput {
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  mode: RouteMode;
  alternatives?: boolean;
  prefer?: "fastest" | "safest";
  language?: "en" | "hi";
}

interface RawProviderRoute {
  coordinates: Coordinates[];
  distanceM: number;
  durationS: number;
  steps: RouteStep[];
  provider: "stadia" | "ors" | "osrm" | "offline";
  approximate?: boolean;
}

interface HazardPoint {
  lat: number;
  lng: number;
  severity: number;
  category: string;
  confirmationsCount: number;
  createdAt: Date | string;
  trustScore: number;
}

function normalizeManeuver(raw: unknown): string {
  const s = String(raw ?? "straight").toLowerCase();
  if (s === "1" || s === "2" || s === "3" || s === "depart") return "depart";
  if (s === "4" || s === "5" || s === "6" || s === "10" || s === "arrive")
    return "arrive";
  if (s.includes("left") || s === "14" || s === "15" || s === "16" || s === "0")
    return "turn-left";
  if (s.includes("right") || s === "9" || s === "11" || s === "12" || s === "1")
    return "turn-right";
  if (s.includes("roundabout") || s === "26" || s === "27") return "roundabout";
  if (s.includes("uturn") || s.includes("u-turn") || s === "13") return "uturn";
  return "straight";
}

export function encodePolyline(coords: Coordinates[]): string {
  let prevLat = 0;
  let prevLng = 0;
  let result = "";

  const encodeValue = (val: number) => {
    let v = val < 0 ? ~(val << 1) : val << 1;
    while (v >= 0x20) {
      result += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    result += String.fromCharCode(v + 63);
  };

  for (const pt of coords) {
    const lat = Math.round(pt.latitude * 1e5);
    const lng = Math.round(pt.longitude * 1e5);
    encodeValue(lat - prevLat);
    encodeValue(lng - prevLng);
    prevLat = lat;
    prevLng = lng;
  }
  return result;
}

/**
 * Safe Google encoded polyline decoder with EOF, shift overflow, and bounds checks.
 */
export function decodePolyline(
  encoded: string,
  precision = 5,
): Coordinates[] {
  if (typeof encoded !== "string" || encoded.length === 0) return [];
  const factor = Math.pow(10, precision);
  let index = 0;
  let lat = 0;
  let lng = 0;
  const coords: Coordinates[] = [];

  const readVarint = (): number | null => {
    let shift = 0;
    let result = 0;
    while (index < encoded.length) {
      const code = encoded.charCodeAt(index++);
      if (!Number.isFinite(code)) return null;
      const byte = code - 63;
      if (byte < 0 || byte > 63) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (byte < 0x20) {
        return result & 1 ? ~(result >> 1) : result >> 1;
      }
      if (shift > 30) return null;
    }
    return null;
  };

  while (index < encoded.length) {
    const dLat = readVarint();
    if (dLat === null) break;
    const dLng = readVarint();
    if (dLng === null) break;
    lat += dLat;
    lng += dLng;
    const fLat = lat / factor;
    const fLng = lng / factor;
    if (
      Number.isFinite(fLat) &&
      Number.isFinite(fLng) &&
      fLat >= -90 &&
      fLat <= 90 &&
      fLng >= -180 &&
      fLng <= 180
    ) {
      coords.push({ latitude: fLat, longitude: fLng });
    }
  }
  return coords;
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

export function sampleRoutePoints(
  coords: Coordinates[],
  spacingM = SAMPLE_SPACING_METERS,
): Coordinates[] {
  if (coords.length === 0) return [];
  if (coords.length === 1) return [coords[0]];
  const sampled: Coordinates[] = [coords[0]];
  let accum = 0;

  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const segLen = haversineMeters(
      prev.latitude,
      prev.longitude,
      curr.latitude,
      curr.longitude,
    );
    if (segLen > spacingM) {
      const steps = Math.min(500, Math.floor(segLen / spacingM));
      for (let s = 1; s <= steps; s++) {
        const frac = (s * spacingM) / segLen;
        if (frac < 1) {
          sampled.push({
            latitude: prev.latitude + (curr.latitude - prev.latitude) * frac,
            longitude:
              prev.longitude + (curr.longitude - prev.longitude) * frac,
          });
        }
      }
      accum = segLen - steps * spacingM;
    } else if (accum + segLen >= spacingM) {
      sampled.push(curr);
      accum = 0;
    } else {
      accum += segLen;
    }
  }
  sampled.push(coords[coords.length - 1]);
  return sampled;
}

export function scoreRouteAgainstHazards(
  coords: Coordinates[],
  hazards: HazardPoint[],
  options?: { waterloggingMultiplier?: number },
): { score: number; hazardCount: number; risk: number } {
  if (hazards.length === 0 || coords.length === 0) {
    return { score: 100, hazardCount: 0, risk: 0 };
  }

  const waterloggingMultiplier =
    options?.waterloggingMultiplier != null &&
    Number.isFinite(options.waterloggingMultiplier) &&
    options.waterloggingMultiplier >= 1.0
      ? options.waterloggingMultiplier
      : 1.0;

  const samples = sampleRoutePoints(coords, SAMPLE_SPACING_METERS);
  let totalRisk = 0;
  let hazardCount = 0;
  const nowMs = Date.now();
  const degDelta = 0.0005; // ~55 m fast pre-filter

  for (const h of hazards) {
    const nearRoute = samples.some(
      (pt) =>
        Math.abs(pt.latitude - h.lat) <= degDelta &&
        Math.abs(pt.longitude - h.lng) <= degDelta &&
        haversineMeters(pt.latitude, pt.longitude, h.lat, h.lng) <=
          HAZARD_RADIUS_METERS,
    );
    if (!nearRoute) continue;

    hazardCount++;
    const createdMs = new Date(h.createdAt).getTime();
    const ageHours = Number.isFinite(createdMs)
      ? Math.max(0, (nowMs - createdMs) / (1000 * 60 * 60))
      : 0;
    const recency = computeCategoryRecencyDecay(h.category, ageHours, 0.25);
    const confirmation = computeConfirmMultiplier(h.confirmationsCount || 0);
    const trust = Math.max(0.5, Math.min(2.0, Number(h.trustScore || 1.0)));
    const seismicMultiplier = getSeismicZoneMultiplier(
      h.lat,
      h.lng,
      h.category,
    );
    const weatherMultiplier =
      h.category === "waterlogging" ? waterloggingMultiplier : 1.0;
    totalRisk +=
      h.severity *
      recency *
      confirmation *
      trust *
      seismicMultiplier *
      weatherMultiplier;
  }

  const riskRounded = Math.round(totalRisk * 100) / 100;
  const score = Math.max(0, Math.min(100, Math.round(100 - totalRisk * 6)));
  return { score, hazardCount, risk: riskRounded };
}

/**
 * Select fastest & safest routes per MAP-6 (1.3x duration threshold) without mutating inputs.
 */
export function selectBestRoutes(
  rawRoutes: ComputedRoute[],
  prefer: "fastest" | "safest",
): { routes: ComputedRoute[]; warning: string | null } {
  if (rawRoutes.length === 0) {
    return { routes: [], warning: "No routes available." };
  }
  const routes = rawRoutes.map((r) => ({ ...r }));

  const fastest = [...routes].sort((a, b) => a.durationS - b.durationS)[0];
  fastest.label = "fastest";

  if (routes.length === 1) {
    return {
      routes: [fastest],
      warning:
        prefer === "safest"
          ? "No alternative route available from provider; showing the single available route."
          : null,
    };
  }

  const withinCap = routes.filter(
    (r) => r.durationS <= fastest.durationS * SAFEST_MAX_DURATION_RATIO,
  );
  const safestCandidate = [...withinCap].sort(
    (a, b) => a.safety.risk - b.safety.risk || a.durationS - b.durationS,
  )[0];

  let warning: string | null = null;
  if (
    safestCandidate &&
    safestCandidate !== fastest &&
    safestCandidate.safety.risk < fastest.safety.risk
  ) {
    safestCandidate.label = "safest";
    safestCandidate.extraSeconds = Math.max(
      0,
      Math.round(safestCandidate.durationS - fastest.durationS),
    );
    safestCandidate.hazardsAvoided = Math.max(
      0,
      fastest.safety.hazardCount - safestCandidate.safety.hazardCount,
    );
  } else if (prefer === "safest" && fastest.safety.hazardCount > 0) {
    const overallSafest = [...routes].sort(
      (a, b) => a.safety.risk - b.safety.risk || a.durationS - b.durationS,
    )[0];
    if (
      overallSafest !== fastest &&
      overallSafest.safety.risk < fastest.safety.risk
    ) {
      warning =
        "Safer alternative exceeds +30% extra travel time; showing the fastest route with caution.";
    }
  }

  const ordered =
    prefer === "safest" &&
    safestCandidate &&
    safestCandidate !== fastest &&
    safestCandidate.safety.risk < fastest.safety.risk
      ? [safestCandidate, ...routes.filter((r) => r !== safestCandidate)]
      : [fastest, ...routes.filter((r) => r !== fastest)];

  for (const r of ordered) {
    if (!r.label) r.label = "alternative";
  }

  return { routes: ordered, warning };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  options: RequestInit = {},
  timeoutMs = ROUTER_TIMEOUT_MS,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "User-Agent": "SAFORA-Safety-Backend/2.0",
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      console.warn(
        `[Routing] Upstream HTTP ${res.status} from ${new URL(url).hostname}`,
      );
      return null;
    }
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromStadia(
  input: RouteRequestInput,
  timeoutMs: number,
): Promise<RawProviderRoute[] | null> {
  const apiKey = (process.env.STADIA_API_KEY || "").trim();
  if (!apiKey) return null;

  const costingMap: Record<RouteMode, string> = {
    walk: "pedestrian",
    bicycle: "bicycle",
    bike: "motorcycle",
    scooter: "motor_scooter",
    car: "auto",
  };
  const body: any = {
    locations: [
      { lat: input.from.lat, lon: input.from.lng },
      { lat: input.to.lat, lon: input.to.lng },
    ],
    costing: costingMap[input.mode],
    directions_options: {
      units: "kilometers",
      language: input.language === "hi" ? "hi-IN" : "en-US",
    },
    alternates: input.alternatives !== false ? 2 : 0,
  };
  if (input.mode === "walk") {
    body.costing_options = { pedestrian: { use_lit: 0.7 } };
  }

  const data = await fetchJsonWithTimeout<any>(
    `https://api.stadiamaps.com/route/v1?api_key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
  if (!data?.trip?.legs?.length) return null;

  const rawTrips = [
    data.trip,
    ...(Array.isArray(data.alternates)
      ? data.alternates.map((a: any) => a?.trip).filter(Boolean)
      : []),
  ];

  return rawTrips
    .map((trip: any): RawProviderRoute | null => {
      const leg = trip.legs?.[0];
      if (!leg?.shape) return null;
      const coordinates = decodePolyline(leg.shape, 6);
      if (coordinates.length < 2) return null;
      const steps: RouteStep[] = Array.isArray(leg.maneuvers)
        ? leg.maneuvers.map((m: any) => ({
            instruction: m.instruction || "Continue",
            maneuver: normalizeManeuver(m.type),
            distanceM: Math.round(Number(m.length || 0) * 1000),
            streetName: Array.isArray(m.street_names)
              ? m.street_names[0]
              : undefined,
            pointIndex: Math.min(
              coordinates.length - 1,
              Math.max(0, Number(m.begin_shape_index || 0)),
            ),
          }))
        : [];
      return {
        coordinates,
        distanceM: Math.round(Number(trip.summary?.length || 0) * 1000),
        durationS: Math.round(Number(trip.summary?.time || 0)),
        steps,
        provider: "stadia",
      };
    })
    .filter((r): r is RawProviderRoute => r !== null);
}

async function fetchFromOrs(
  input: RouteRequestInput,
  timeoutMs: number,
): Promise<RawProviderRoute[] | null> {
  const apiKey = (process.env.ORS_API_KEY || "").trim();
  if (!apiKey) return null;

  const profileMap: Record<RouteMode, string> = {
    walk: "foot-walking",
    bicycle: "cycling-regular",
    bike: "driving-car",
    scooter: "driving-car",
    car: "driving-car",
  };
  const body: any = {
    coordinates: [
      [input.from.lng, input.from.lat],
      [input.to.lng, input.to.lat],
    ],
    instructions: true,
    language: input.language === "hi" ? "hi" : "en",
  };
  // ORS rejects alternative_routes above 100km
  const straightM = haversineMeters(
    input.from.lat,
    input.from.lng,
    input.to.lat,
    input.to.lng,
  );
  if (input.alternatives !== false && straightM <= ORS_MAX_ALT_DISTANCE_M) {
    body.alternative_routes = { target_count: 3, share_factor: 0.6 };
  }

  const data = await fetchJsonWithTimeout<any>(
    `https://api.openrouteservice.org/v2/directions/${profileMap[input.mode]}/geojson`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey,
      },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
  if (!Array.isArray(data?.features) || data.features.length === 0) return null;

  return data.features
    .map((f: any): RawProviderRoute | null => {
      const coords = f.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return null;
      const coordinates: Coordinates[] = coords.map(
        ([lng, lat]: [number, number]) => ({
          latitude: lat,
          longitude: lng,
        }),
      );
      const seg = f.properties?.segments?.[0];
      const steps: RouteStep[] = Array.isArray(seg?.steps)
        ? seg.steps.map((s: any) => ({
            instruction: s.instruction || "Continue",
            maneuver: normalizeManeuver(s.type),
            distanceM: Math.round(Number(s.distance || 0)),
            streetName: s.name && s.name !== "-" ? s.name : undefined,
            pointIndex: Math.min(
              coordinates.length - 1,
              Math.max(0, Number(s.way_points?.[0] || 0)),
            ),
          }))
        : [];
      return {
        coordinates,
        distanceM: Math.round(Number(f.properties?.summary?.distance || 0)),
        durationS: Math.round(Number(f.properties?.summary?.duration || 0)),
        steps,
        provider: "ors",
      };
    })
    .filter((r: RawProviderRoute | null): r is RawProviderRoute => r !== null);
}

/**
 * Find closest coordinate vertex scanning monotonically forward from `startIdx`
 * so OSRM steps[].pointIndex maps to actual geometry indices.
 */
function findForwardPointIndex(
  coordinates: Coordinates[],
  targetLngLat: [number, number] | undefined,
  startIdx: number,
): number {
  if (!Array.isArray(targetLngLat) || targetLngLat.length < 2) return startIdx;
  const [tLng, tLat] = targetLngLat;
  let bestIdx = startIdx;
  let bestDist = Infinity;
  for (let i = startIdx; i < coordinates.length; i++) {
    const d = haversineMeters(
      coordinates[i].latitude,
      coordinates[i].longitude,
      tLat,
      tLng,
    );
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
      if (d < 3) break;
    }
  }
  return bestIdx;
}

async function fetchFromFossgisOsrm(
  input: RouteRequestInput,
  timeoutMs: number,
): Promise<RawProviderRoute[] | null> {
  const baseMap: Record<RouteMode, { host: string; profile: string }> = {
    walk: {
      host: "https://routing.openstreetmap.de/routed-foot",
      profile: "foot",
    },
    bicycle: {
      host: "https://routing.openstreetmap.de/routed-bike",
      profile: "bike",
    },
    bike: {
      host: "https://routing.openstreetmap.de/routed-car",
      profile: "driving",
    },
    scooter: {
      host: "https://routing.openstreetmap.de/routed-car",
      profile: "driving",
    },
    car: {
      host: "https://routing.openstreetmap.de/routed-car",
      profile: "driving",
    },
  };
  const cfg = baseMap[input.mode];
  const altParam = input.alternatives !== false ? "true" : "false";
  const url =
    `${cfg.host}/route/v1/${cfg.profile}/` +
    `${input.from.lng},${input.from.lat};${input.to.lng},${input.to.lat}` +
    `?overview=full&geometries=geojson&steps=true&alternatives=${altParam}`;

  const data = await fetchJsonWithTimeout<any>(url, {}, timeoutMs);
  if (!Array.isArray(data?.routes) || data.routes.length === 0) return null;

  return data.routes
    .map((r: any): RawProviderRoute | null => {
      const coords = r.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return null;
      const coordinates: Coordinates[] = coords.map(
        ([lng, lat]: [number, number]) => ({
          latitude: lat,
          longitude: lng,
        }),
      );
      const legSteps = r.legs?.[0]?.steps;
      let cursorIdx = 0;
      const steps: RouteStep[] = Array.isArray(legSteps)
        ? legSteps.map((s: any) => {
            const pointIndex = findForwardPointIndex(
              coordinates,
              s.maneuver?.location,
              cursorIdx,
            );
            cursorIdx = pointIndex;
            const mod = s.maneuver?.modifier ? ` ${s.maneuver.modifier}` : "";
            return {
              instruction: s.name
                ? `${s.maneuver?.type || "Continue"}${mod} onto ${s.name}`
                : `${s.maneuver?.type || "Continue"}${mod}`,
              maneuver: normalizeManeuver(
                `${s.maneuver?.type || "straight"}${mod}`,
              ),
              distanceM: Math.round(Number(s.distance || 0)),
              streetName: s.name || undefined,
              pointIndex,
            };
          })
        : [];
      return {
        coordinates,
        distanceM: Math.round(Number(r.distance || 0)),
        durationS: Math.round(Number(r.duration || 0)),
        steps,
        provider: "osrm",
      };
    })
    .filter((r: RawProviderRoute | null): r is RawProviderRoute => r !== null);
}

export function buildOfflineFallback(
  input: RouteRequestInput,
): RawProviderRoute {
  const straightM = haversineMeters(
    input.from.lat,
    input.from.lng,
    input.to.lat,
    input.to.lng,
  );
  const distanceM = Math.max(50, Math.round(straightM * 1.25));
  const durationS =
    input.mode === "walk"
      ? Math.max(60, Math.round(distanceM / 1.6))
      : input.mode === "bicycle"
        ? Math.max(60, Math.round(distanceM / 4.16) + 15) // ~15 km/h bicycle
        : input.mode === "bike"
          ? Math.max(60, Math.round(distanceM / 8.88) + 20) // ~32 km/h motorcycle
          : input.mode === "scooter"
            ? Math.max(60, Math.round(distanceM / 7.78) + 25) // ~28 km/h scooter
            : Math.max(90, Math.round(distanceM / 7.22) + 45);
  return {
    coordinates: [
      { latitude: input.from.lat, longitude: input.from.lng },
      { latitude: input.to.lat, longitude: input.to.lng },
    ],
    distanceM,
    durationS,
    steps: [
      {
        instruction: "Head toward destination (approximate route)",
        maneuver: "depart",
        distanceM,
        pointIndex: 0,
      },
    ],
    provider: "offline",
    approximate: true,
  };
}

async function fetchHazardsForRoutes(
  routes: RawProviderRoute[],
): Promise<HazardPoint[]> {
  const lineWkts: string[] = [];
  for (const r of routes) {
    const valid = r.coordinates.filter(
      (c) => Number.isFinite(c.latitude) && Number.isFinite(c.longitude),
    );
    if (valid.length >= 2) {
      // Sample down to keep WKT compact for PostGIS ST_DWithin
      const compact = sampleRoutePoints(valid, 100);
      const pts = compact
        .map((c) => `${c.longitude} ${c.latitude}`)
        .join(", ");
      lineWkts.push(`LINESTRING(${pts})`);
    }
  }
  if (lineWkts.length === 0) return [];

  try {
    const geomCollectionWkt = `GEOMETRYCOLLECTION(${lineWkts.join(", ")})`;
    const res = await db.query(
      `SELECT r.latitude,
              r.longitude,
              r.severity,
              r.category,
              r.confirmations_count,
              r.created_at,
              COALESCE(u.trust_score, 1.0) AS trust_score
       FROM reports r
       LEFT JOIN users u ON u.id = r.user_id
       WHERE r.status = 'active'
         AND r.duplicate_of IS NULL
         AND ST_DWithin(
           r.location,
           ST_GeomFromText($1, 4326)::geography,
           $2
         )
       ORDER BY r.severity DESC, r.created_at DESC
       LIMIT 300;`,
      [geomCollectionWkt, HAZARD_RADIUS_METERS + 5],
    );
    return res.rows.map((row: any) => ({
      lat: Number(row.latitude),
      lng: Number(row.longitude),
      severity: Number(row.severity || 1),
      category: row.category || "other",
      confirmationsCount: Number(row.confirmations_count || 0),
      createdAt: row.created_at,
      trustScore: Number(row.trust_score ?? 1.0),
    }));
  } catch (err) {
    console.warn("[Routing] Failed fetching corridor hazards:", err);
    return [];
  }
}

export class RoutingService {
  static async computeRoutes(
    input: RouteRequestInput,
  ): Promise<RouteResponse> {
    const prefer = input.prefer || "fastest";
    const language = input.language || "en";
    const cacheKey = [
      "route_v2",
      input.mode,
      input.from.lat.toFixed(4),
      input.from.lng.toFixed(4),
      input.to.lat.toFixed(4),
      input.to.lng.toFixed(4),
      prefer,
      language,
      input.alternatives === false ? "0" : "1",
    ].join("_");

    const cached = MemoryCache.get<RouteResponse>(cacheKey);
    if (cached) return cached;

    const deadline = Date.now() + ROUTE_DEADLINE_MS;
    const remTimeout = () =>
      Math.max(1000, Math.min(ROUTER_TIMEOUT_MS, deadline - Date.now()));

    let rawRoutes: RawProviderRoute[] | null = null;
    if (Date.now() < deadline) rawRoutes = await fetchFromStadia(input, remTimeout());
    if (!rawRoutes && Date.now() < deadline)
      rawRoutes = await fetchFromOrs(input, remTimeout());
    if (!rawRoutes && Date.now() < deadline)
      rawRoutes = await fetchFromFossgisOsrm(input, remTimeout());
    if (!rawRoutes || rawRoutes.length === 0) {
      rawRoutes = [buildOfflineFallback(input)];
    }

    const hazards = await fetchHazardsForRoutes(rawRoutes);

    const hasWaterlogging = hazards.some((h) => h.category === "waterlogging");
    const waterloggingMultiplier = hasWaterlogging
      ? await WeatherService.getCachedWaterloggingMultiplier(
          input.from.lat,
          input.from.lng,
        ).catch(() => 1.0)
      : 1.0;

    const computed: ComputedRoute[] = rawRoutes.map((r) => ({
      geometry: encodePolyline(r.coordinates),
      coordinates: r.coordinates,
      distanceM: r.distanceM,
      durationS: r.durationS,
      steps: r.steps,
      safety: scoreRouteAgainstHazards(r.coordinates, hazards, {
        waterloggingMultiplier,
      }),
      provider: r.provider,
      approximate: Boolean(r.approximate),
    }));

    const { routes, warning } = selectBestRoutes(computed, prefer);
    const response: RouteResponse = {
      success: true,
      mode: input.mode,
      prefer,
      provider: routes[0]?.provider || "offline",
      warning,
      routes,
    };

    if (response.provider !== "offline") {
      MemoryCache.set(cacheKey, response, ROUTE_CACHE_TTL_SECONDS);
    }

    return response;
  }
}
