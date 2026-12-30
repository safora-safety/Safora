import { WeatherConditions } from "@safora/shared-types";
import { db } from "../config/database";
import { FirebaseService } from "./firebaseService";

const WEATHER_TTL_MS = 15 * 60 * 1000;
const WEATHER_CACHE_PURGE_INTERVAL_MS = 60 * 60 * 1000;
const WEATHER_CACHE_RETENTION_HOURS = 24;
const DEHRADUN_LAT = 30.3165;
const DEHRADUN_LNG = 78.0322;
const DEFAULT_QUAKE_RADIUS_KM = 200;
const DEFAULT_QUAKE_MIN_MAG = 3.5;
const DEFAULT_QUAKE_EXPIRY_HOURS = 48;
const DEFAULT_SACHET_FEED_URL =
  "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml";
const DEFAULT_SACHET_EXPIRY_HOURS = 24;
export const ADVISORY_FCM_TOPIC = "advisory-uttarakhand";

const UTTARAKHAND_KEYWORD_RE =
  /\b(?:uttarakhand|dehradun|rishikesh|haridwar|mussoorie|nainital|chamoli|uttarkashi|rudraprayag|pithoragarh|bageshwar|almora|tehri|pauri|champawat|udhamsingh|udham\s*singh)\b/i;

export interface SachetRssItem {
  externalId: string;
  title: string;
  description: string;
  pubDate: string | null;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractXmlTag(block: string, tagName: string): string | null {
  const re = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    "i",
  );
  const match = block.match(re);
  if (!match) return null;
  const decoded = decodeXmlEntities(match[1]);
  const cleaned = decoded.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return cleaned || null;
}

export function parseSachetRssItems(xml: string): SachetRssItem[] {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const items: SachetRssItem[] = [];
  const itemRe = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(xml)) !== null) {
    const block = match[1];
    const guid = extractXmlTag(block, "guid");
    const link = extractXmlTag(block, "link");
    const externalId = guid || link;
    const title = extractXmlTag(block, "title");
    const description = extractXmlTag(block, "description") || "";
    const pubDate = extractXmlTag(block, "pubDate");
    if (!externalId || !title) continue;
    if (!UTTARAKHAND_KEYWORD_RE.test(`${title} ${description}`)) continue;
    items.push({ externalId, title, description, pubDate });
  }
  return items;
}

function classifySachetSeverity(
  title: string,
  description: string,
): "minor" | "moderate" | "severe" | "extreme" {
  const text = `${title} ${description}`;
  if (/\b(?:red alert|extreme|flash flood|cloudburst|severe cyclone)\b/i.test(text)) {
    return "extreme";
  }
  if (
    /\b(?:orange alert|heavy rain|very heavy|landslide|lightning|thunderstorm|flood|severe)\b/i.test(
      text,
    )
  ) {
    return "severe";
  }
  return "moderate";
}

// India service bounding box (prevents unauthenticated global cache/quota exhaustion)
const SERVICE_BBOX = {
  minLat: 6.0,
  maxLat: 37.5,
  minLng: 68.0,
  maxLng: 97.5,
};

const inFlightWeather = new Map<string, Promise<WeatherConditions | null>>();
let inFlightQuakePoll: Promise<{ checked: number; inserted: number }> | null =
  null;
let inFlightSachetPoll: Promise<{
  checked: number;
  inserted: number;
  available: boolean;
}> | null = null;
let lastWeatherPurgeAt = 0;

function normalizeZero(n: number): number {
  return Object.is(n, -0) || Math.abs(n) < 1e-9 ? 0 : n;
}

export function isWithinWeatherServiceBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= SERVICE_BBOX.minLat &&
    lat <= SERVICE_BBOX.maxLat &&
    lng >= SERVICE_BBOX.minLng &&
    lng <= SERVICE_BBOX.maxLng
  );
}

export function toWeatherGridCell(lat: number, lng: number): string {
  // ~1.1 km grid cell resolution; normalize -0.00 to 0.00
  const rLat = normalizeZero(Number(lat.toFixed(2)));
  const rLng = normalizeZero(Number(lng.toFixed(2)));
  return `${rLat.toFixed(2)},${rLng.toFixed(2)}`;
}

export function classifyWeatherCode(code: number | null, precipMm: number): {
  label: string;
  multiplier: number;
  cautionBanner: string | null;
} {
  const c = code ?? -1;
  // Thunderstorms (95, 96, 99) or heavy rain (65, 82) or >= 5 mm/h precipitation
  if (c === 95 || c === 96 || c === 99 || c === 65 || c === 82 || precipMm >= 5) {
    return {
      label: c >= 95 ? "Thunderstorm" : "Heavy Rain",
      multiplier: 1.5,
      cautionBanner:
        "Heavy rain/thunderstorm active — waterlogging risk is elevated right now.",
    };
  }
  // Moderate rain (63, 81) or 1.5..5 mm/h
  if (c === 63 || c === 81 || precipMm >= 1.5) {
    return {
      label: "Moderate Rain",
      multiplier: 1.3,
      cautionBanner:
        "Moderate rain active — watch for waterlogged stretches and slippery roads.",
    };
  }
  // Snow (71-77, 85-86)
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) {
    return { label: "Snow", multiplier: 1.0, cautionBanner: null };
  }
  // Fog (45, 48)
  if (c === 45 || c === 48) {
    return {
      label: "Fog",
      multiplier: 1.0,
      cautionBanner: "Low visibility due to fog — stay on well-lit main roads.",
    };
  }
  if (c === 51 || c === 53 || c === 55 || c === 61 || c === 80 || precipMm > 0) {
    return { label: "Light Rain", multiplier: 1.0, cautionBanner: null };
  }
  if (c === 0) return { label: "Clear", multiplier: 1.0, cautionBanner: null };
  if (c >= 1 && c <= 3) {
    return { label: "Partly Cloudy", multiplier: 1.0, cautionBanner: null };
  }
  return { label: "Fair", multiplier: 1.0, cautionBanner: null };
}

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/**
 * WX-3: Static BIS Seismic Zone IV/V multiplier for landslide, road_hazard & damaged_bridge reports.
 * Approximate Uttarakhand Zone V (high Himalayan belt) vs Zone IV (Dehradun / foothills).
 */
export function getSeismicZoneMultiplier(
  lat: number,
  lng: number,
  category: string,
): number {
  if (
    category !== "landslide" &&
    category !== "road_hazard" &&
    category !== "damaged_bridge"
  ) {
    return 1.0;
  }
  // Zone V high-Himalayan Uttarakhand (Chamoli, Rudraprayag, Uttarkashi, Pithoragarh, Bageshwar belt)
  if (lat >= 30.4 && lat <= 31.6 && lng >= 78.2 && lng <= 81.1) {
    return 1.35;
  }
  // Zone IV broader Uttarakhand / Dehradun foothills
  if (lat >= 28.7 && lat <= 31.5 && lng >= 77.5 && lng <= 81.1) {
    return 1.2;
  }
  return 1.0;
}

export class WeatherService {
  /**
   * WX-1: Cache-only lookup for full WeatherConditions from weather_cache.
   * Never triggers an external HTTP fetch; returns null on miss, bounds exit, or error.
   */
  static async getCachedConditions(
    lat: number,
    lng: number,
  ): Promise<WeatherConditions | null> {
    if (!isWithinWeatherServiceBounds(lat, lng)) {
      return null;
    }
    try {
      const gridCell = toWeatherGridCell(lat, lng);
      const cached = await db.query(
        `SELECT conditions, fetched_at
         FROM weather_cache
         WHERE grid_cell = $1
         LIMIT 1;`,
        [gridCell],
      );
      const row = cached.rows?.[0];
      if (!row || !row.conditions) return null;
      const ageMs = Date.now() - new Date(row.fetched_at).getTime();
      if (!Number.isFinite(ageMs) || ageMs >= WEATHER_TTL_MS) return null;
      return row.conditions as WeatherConditions;
    } catch {
      return null;
    }
  }

  /**
   * WX-1: Cache-only lookup for waterloggingMultiplier from weather_cache.
   * Never triggers an external HTTP fetch; returns 1.0 on miss, bounds exit, or error.
   */
  static async getCachedWaterloggingMultiplier(
    lat: number,
    lng: number,
  ): Promise<number> {
    if (!isWithinWeatherServiceBounds(lat, lng)) {
      return 1.0;
    }
    try {
      const gridCell = toWeatherGridCell(lat, lng);
      const cached = await db.query(
        `SELECT conditions, fetched_at
         FROM weather_cache
         WHERE grid_cell = $1
         LIMIT 1;`,
        [gridCell],
      );
      const row = cached.rows?.[0];
      if (!row || !row.conditions) return 1.0;
      const ageMs = Date.now() - new Date(row.fetched_at).getTime();
      if (!Number.isFinite(ageMs) || ageMs >= WEATHER_TTL_MS) return 1.0;
      const mult = Number(row.conditions.waterloggingMultiplier);
      return Number.isFinite(mult) && mult >= 1.0 && mult <= 2.0 ? mult : 1.0;
    } catch {
      return 1.0;
    }
  }
  /**
   * WX-1: Proxies Open-Meteo with a 15-minute PostgreSQL cache per ~1 km cell.
   * Fails softly (returns null) if upstream is unreachable so UI is never alarmed.
   */
  static async getWeather(
    lat: number,
    lng: number,
  ): Promise<WeatherConditions | null> {
    if (!isWithinWeatherServiceBounds(lat, lng)) {
      return null;
    }

    const gridCell = toWeatherGridCell(lat, lng);
    const [gridLat, gridLng] = gridCell.split(",");

    const inflight = inFlightWeather.get(gridCell);
    if (inflight) return inflight;

    const promise = (async (): Promise<WeatherConditions | null> => {
      try {
        const cached = await db.query(
          `SELECT conditions, fetched_at
           FROM weather_cache
           WHERE grid_cell = $1
           LIMIT 1;`,
          [gridCell],
        );
        const row = cached.rows[0];
        if (row) {
          const ageMs = Date.now() - new Date(row.fetched_at).getTime();
          if (Number.isFinite(ageMs) && ageMs < WEATHER_TTL_MS && row.conditions) {
            return row.conditions as WeatherConditions;
          }
        }
      } catch {
        // Cache lookup failed; attempt fresh fetch
      }

      // Opportunistic stale cache cleanup (at most once per hour)
      if (Date.now() - lastWeatherPurgeAt > WEATHER_CACHE_PURGE_INTERVAL_MS) {
        lastWeatherPurgeAt = Date.now();
        db.query(
          `DELETE FROM weather_cache
           WHERE fetched_at < NOW() - ($1 || ' hours')::interval;`,
          [String(WEATHER_CACHE_RETENTION_HOURS)],
        ).catch(() => {});
      }

      try {
        const url =
          `https://api.open-meteo.com/v1/forecast` +
          `?latitude=${encodeURIComponent(gridLat)}` +
          `&longitude=${encodeURIComponent(gridLng)}` +
          `&current=temperature_2m,precipitation,wind_speed_10m,weather_code,is_day` +
          `&daily=sunrise,sunset&timezone=auto&forecast_days=1`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        let data: any;
        try {
          const res = await fetch(url, { signal: controller.signal });
          if (!res.ok) return null;
          data = await res.json();
        } finally {
          clearTimeout(timeout);
        }

        const cur = data?.current || {};
        const rawPrecip = Number(cur.precipitation);
        const precipMm =
          Number.isFinite(rawPrecip) && rawPrecip >= 0 ? rawPrecip : 0;
        const rawCode =
          cur.weather_code != null ? Number(cur.weather_code) : NaN;
        const weatherCode = Number.isFinite(rawCode) ? rawCode : null;
        const rawTemp =
          cur.temperature_2m != null ? Number(cur.temperature_2m) : NaN;
        const temperatureC = Number.isFinite(rawTemp) ? rawTemp : null;
        const rawWind =
          cur.wind_speed_10m != null ? Number(cur.wind_speed_10m) : NaN;
        const windSpeedKmh =
          Number.isFinite(rawWind) && rawWind >= 0 ? rawWind : null;
        const isDay =
          cur.is_day === 1 ? true : cur.is_day === 0 ? false : null;
        const sunriseIso =
          typeof data?.daily?.sunrise?.[0] === "string"
            ? data.daily.sunrise[0]
            : null;
        const sunsetIso =
          typeof data?.daily?.sunset?.[0] === "string"
            ? data.daily.sunset[0]
            : null;

        const { label, multiplier, cautionBanner } = classifyWeatherCode(
          weatherCode,
          precipMm,
        );

        const conditions: WeatherConditions = {
          gridCell,
          temperatureC,
          precipitationMm: precipMm,
          windSpeedKmh,
          weatherCode,
          conditionLabel: label,
          cautionBanner,
          waterloggingMultiplier: multiplier,
          sunriseIso,
          sunsetIso,
          isDay,
          attribution: "Weather data by Open-Meteo.com (CC BY 4.0)",
          fetchedAt: new Date().toISOString(),
        };

        await db
          .query(
            `INSERT INTO weather_cache (grid_cell, conditions, fetched_at)
             VALUES ($1, $2::jsonb, CURRENT_TIMESTAMP)
             ON CONFLICT (grid_cell) DO UPDATE SET
               conditions = EXCLUDED.conditions,
               fetched_at = CURRENT_TIMESTAMP;`,
            [gridCell, JSON.stringify(conditions)],
          )
          .catch(() => {});

        return conditions;
      } catch (err) {
        console.warn(
          "[Weather] Open-Meteo unavailable:",
          err instanceof Error ? err.message : String(err),
        );
        return null;
      }
    })();

    inFlightWeather.set(gridCell, promise);
    try {
      return await promise;
    } finally {
      inFlightWeather.delete(gridCell);
    }
  }

  /**
   * WX-2: Polls USGS GeoJSON feed and stores time-limited advisories for earthquakes
   * within radiusKm of Uttarakhand/Dehradun with mag >= minMag.
   * Never feeds live route recalculation (awareness advisory only).
   */
  static async pollUsgsEarthquakes(options?: {
    centerLat?: number;
    centerLng?: number;
    centerLabel?: string;
    radiusKm?: number;
    minMag?: number;
  }): Promise<{ checked: number; inserted: number }> {
    if (inFlightQuakePoll) return inFlightQuakePoll;

    const run = async (): Promise<{ checked: number; inserted: number }> => {
      const centerLat = options?.centerLat ?? DEHRADUN_LAT;
      const centerLng = options?.centerLng ?? DEHRADUN_LNG;
      const isDefaultCenter =
        options?.centerLat === undefined && options?.centerLng === undefined;
      const centerLabel =
        options?.centerLabel?.trim() ||
        (isDefaultCenter ? "Dehradun" : "monitoring center");

      const rawRadius =
        options?.radiusKm ?? Number(process.env.USGS_RADIUS_KM);
      const radiusKm = Number.isFinite(rawRadius) && rawRadius > 0
        ? Math.min(1000, Math.max(10, rawRadius))
        : DEFAULT_QUAKE_RADIUS_KM;

      const rawMinMag = options?.minMag ?? Number(process.env.USGS_MIN_MAG);
      const minMag = Number.isFinite(rawMinMag) && rawMinMag > 0
        ? Math.min(9.5, Math.max(2.5, rawMinMag))
        : DEFAULT_QUAKE_MIN_MAG;

      const feedUrl =
        "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson";
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      let json: any;
      try {
        const res = await fetch(feedUrl, { signal: controller.signal });
        if (!res.ok) {
          throw new Error(`USGS HTTP ${res.status}`);
        }
        json = await res.json();
      } finally {
        clearTimeout(timeout);
      }

      const features: any[] = Array.isArray(json?.features) ? json.features : [];
      let inserted = 0;

      for (const f of features) {
        try {
          const extId = f?.id ? String(f.id) : null;
          const mag = Number(f?.properties?.mag);
          const coords = f?.geometry?.coordinates;
          if (
            !extId ||
            !Number.isFinite(mag) ||
            !Array.isArray(coords) ||
            coords.length < 2
          ) {
            continue;
          }
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          if (
            !Number.isFinite(lat) ||
            !Number.isFinite(lng) ||
            lat < -90 ||
            lat > 90 ||
            lng < -180 ||
            lng > 180
          ) {
            continue;
          }
          if (mag < minMag) continue;

          const distKm = Math.round(haversineKm(centerLat, centerLng, lat, lng));
          if (distKm > radiusKm) continue;

          const rawTime = f?.properties?.time;
          const eventTime =
            rawTime != null ? new Date(Number(rawTime)) : new Date();
          if (!Number.isFinite(eventTime.getTime())) continue;

          const expiresAt = new Date(
            eventTime.getTime() + DEFAULT_QUAKE_EXPIRY_HOURS * 3600 * 1000,
          );
          if (expiresAt.getTime() <= Date.now()) continue;

          const severity =
            mag >= 6.0
              ? "extreme"
              : mag >= 5.0
                ? "severe"
                : mag >= 4.0
                  ? "moderate"
                  : "minor";
          const impactRadiusKm =
            mag >= 6.0 ? 120 : mag >= 5.0 ? 80 : mag >= 4.0 ? 50 : 30;
          const place = String(f?.properties?.place || "Uttarakhand region");
          const headline = `M${mag.toFixed(1)} earthquake detected ${distKm} km from ${centerLabel} — watch for landslides or damaged roads.`;
          const description = `${place}. Time-limited safety advisory; check official authorities (112 / NDMA Sachet) and avoid unstable slopes.`;

          const res = await db.query(
            `INSERT INTO advisories
               (source, external_id, event, severity, urgency, headline, description, center_lat, center_lng, radius_km, effective_at, expires_at)
             VALUES ('usgs', $1, 'earthquake', $2, 'expected', $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL DO NOTHING
             RETURNING id;`,
            [
              extId,
              severity,
              headline,
              description,
              lat,
              lng,
              impactRadiusKm,
              eventTime,
              expiresAt,
            ],
          );
          if ((res.rowCount ?? 0) > 0) {
            inserted++;
            if (mag >= 4.0) {
              FirebaseService.sendTopicAlert(ADVISORY_FCM_TOPIC, {
                title: `Earthquake Advisory (M${mag.toFixed(1)})`,
                body: headline,
                data: {
                  type: "ADVISORY_ALERT",
                  source: "usgs",
                  advisoryId: String(res.rows?.[0]?.id ?? ""),
                  severity,
                  externalId: extId,
                },
                priority: "high",
              }).catch(() => {});
            }
          }
        } catch (featureErr) {
          console.warn(
            "[Weather] Skipping malformed USGS feature:",
            featureErr instanceof Error ? featureErr.message : String(featureErr),
          );
        }
      }

      return { checked: features.length, inserted };
    };

    inFlightQuakePoll = run();
    try {
      return await inFlightQuakePoll;
    } finally {
      inFlightQuakePoll = null;
    }
  }

  /**
   * M8: Polls NDMA Sachet CAP/RSS feed for Uttarakhand advisories.
   * Soft-fails cleanly if upstream blocks cloud IPs or times out.
   */
  static async pollSachetAlerts(
    feedUrl?: string,
  ): Promise<{ checked: number; inserted: number; available: boolean }> {
    if (inFlightSachetPoll) return inFlightSachetPoll;

    const run = async (): Promise<{
      checked: number;
      inserted: number;
      available: boolean;
    }> => {
      const targetUrl =
        (feedUrl && feedUrl.trim()) ||
        (process.env.SACHET_FEED_URL || "").trim() ||
        DEFAULT_SACHET_FEED_URL;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      let xml: string;
      try {
        const res = await fetch(targetUrl, { signal: controller.signal });
        if (!res.ok) {
          console.warn(`[Weather] Sachet RSS HTTP ${res.status}; skipping.`);
          return { checked: 0, inserted: 0, available: false };
        }
        xml = await res.text();
      } catch (err) {
        console.warn(
          "[Weather] Sachet RSS unavailable:",
          err instanceof Error ? err.message : String(err),
        );
        return { checked: 0, inserted: 0, available: false };
      } finally {
        clearTimeout(timeout);
      }

      const checked = (xml.match(/<item(?:\s[^>]*)?>/gi) || []).length;
      const items = parseSachetRssItems(xml);
      let inserted = 0;

      for (const item of items) {
        try {
          const parsedDate = item.pubDate ? new Date(item.pubDate) : new Date();
          const effectiveAt = Number.isFinite(parsedDate.getTime())
            ? parsedDate
            : new Date();
          const expiresAt = new Date(
            effectiveAt.getTime() + DEFAULT_SACHET_EXPIRY_HOURS * 3600 * 1000,
          );
          if (expiresAt.getTime() <= Date.now()) continue;

          const severity = classifySachetSeverity(item.title, item.description);
          const description =
            item.description ||
            "Official NDMA Sachet advisory for Uttarakhand.";

          const ins = await db.query(
            `INSERT INTO advisories
               (source, external_id, event, severity, urgency, headline, description, effective_at, expires_at)
             VALUES ('sachet', $1, 'cap_advisory', $2, 'expected', $3, $4, $5, $6)
             ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL DO NOTHING
             RETURNING id;`,
            [
              item.externalId,
              severity,
              item.title,
              description,
              effectiveAt,
              expiresAt,
            ],
          );

          if ((ins.rowCount ?? 0) > 0) {
            inserted++;
            FirebaseService.sendTopicAlert(ADVISORY_FCM_TOPIC, {
              title: "NDMA Sachet Advisory",
              body: item.title,
              data: {
                type: "ADVISORY_ALERT",
                source: "sachet",
                advisoryId: String(ins.rows?.[0]?.id ?? ""),
                severity,
                externalId: item.externalId,
              },
              priority:
                severity === "extreme" || severity === "severe"
                  ? "high"
                  : "normal",
            }).catch(() => {});
          }
        } catch (itemErr) {
          console.warn(
            "[Weather] Skipping malformed Sachet item:",
            itemErr instanceof Error ? itemErr.message : String(itemErr),
          );
        }
      }

      return { checked, inserted, available: true };
    };

    inFlightSachetPoll = run();
    try {
      return await inFlightSachetPoll;
    } finally {
      inFlightSachetPoll = null;
    }
  }
}
