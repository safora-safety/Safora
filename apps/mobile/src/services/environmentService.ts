import {
  AdvisoryItem,
  SafePlace,
  SafeStop,
  WeatherConditions,
} from '@safora/shared-types';
import { apiClient } from './apiClient';

export interface AppVersionInfo {
  latestVersion: string;
  minSupportedVersion: string;
  criticalUpdate: boolean;
  releasesUrl?: string | null;
}

export interface PlaceAuditPayload {
  latitude: number;
  longitude: number;
  lighting: number;
  openness: number;
  visibility: number;
  crowd: number;
  security: number;
  walkpath: number;
  public_transport: number;
  gender_usage: number;
  feeling: number;
  note?: string;
}

export interface PlaceAuditResult {
  success: boolean;
  audit?: any;
  message?: string;
}

function parseWmoCode(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 99) return null;
  return Math.round(num);
}

function classifyWeatherCode(
  code: number | null,
  precipMm: number,
): {
  label: string;
  multiplier: number;
  cautionBanner: string | null;
} {
  const c = code ?? -1;
  // Thunderstorms (95, 96, 99) or heavy rain (65, 82) or >= 5 mm/h precipitation
  if (
    c === 95 ||
    c === 96 ||
    c === 99 ||
    c === 65 ||
    c === 82 ||
    precipMm >= 5
  ) {
    return {
      label: c >= 95 ? 'Thunderstorm' : 'Heavy Rain',
      multiplier: 1.5,
      cautionBanner:
        'Heavy rain/thunderstorm active — waterlogging risk is elevated right now.',
    };
  }
  // Moderate rain (63, 81) or 1.5..5 mm/h
  if (c === 63 || c === 81 || precipMm >= 1.5) {
    return {
      label: 'Moderate Rain',
      multiplier: 1.3,
      cautionBanner:
        'Moderate rain active — watch for waterlogged stretches and slippery roads.',
    };
  }
  // Snow (71-77, 85-86)
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) {
    return { label: 'Snow', multiplier: 1.0, cautionBanner: null };
  }
  // Fog (45, 48)
  if (c === 45 || c === 48) {
    return {
      label: 'Fog',
      multiplier: 1.0,
      cautionBanner:
        'Low visibility due to fog — stay on well-lit main roads.',
    };
  }
  if (
    c === 51 ||
    c === 53 ||
    c === 55 ||
    c === 61 ||
    c === 80 ||
    precipMm > 0
  ) {
    return { label: 'Light Rain', multiplier: 1.0, cautionBanner: null };
  }
  if (c === 0) return { label: 'Clear', multiplier: 1.0, cautionBanner: null };
  if (c >= 1 && c <= 3) {
    return { label: 'Partly Cloudy', multiplier: 1.0, cautionBanner: null };
  }
  return { label: 'Fair', multiplier: 1.0, cautionBanner: null };
}

export class EnvironmentService {
  /**
   * ENG-7: Soft-failing remote version check (returns null on error).
   */
  static async checkAppVersion(): Promise<AppVersionInfo | null> {
    try {
      const res = await apiClient.get<{
        success: boolean;
        latestVersion?: string;
        minSupportedVersion?: string;
        criticalUpdate?: boolean;
        releasesUrl?: string | null;
      }>('/app/version', { timeout: 6000 });
      if (!res.data || typeof res.data.latestVersion !== 'string') {
        return null;
      }
      return {
        latestVersion: res.data.latestVersion,
        minSupportedVersion: res.data.minSupportedVersion || '1.0.0',
        criticalUpdate: Boolean(res.data.criticalUpdate),
        releasesUrl: res.data.releasesUrl ?? null,
      };
    } catch (err) {
      if (__DEV__) {
        console.warn('[EnvironmentService] checkAppVersion failed:', err);
      }
      return null;
    }
  }

  /**
   * LOC-4: Submit a 9-factor SafetiPin-style place safety audit.
   */
  static async submitPlaceAudit(
    data: PlaceAuditPayload,
  ): Promise<PlaceAuditResult> {
    const res = await apiClient.post<PlaceAuditResult>('/place-audits', data, {
      timeout: 10000,
    });
    return res.data;
  }

  /**
   * WX-1: Proxies via Safora backend first; falls back directly to free Open-Meteo
   * from the device IP so cloud throttling or cold starts never leave the card stuck.
   */
  static async getWeather(
    lat: number,
    lng: number,
  ): Promise<WeatherConditions | null> {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    try {
      const res = await apiClient.get<{
        success: boolean;
        available: boolean;
        weather: WeatherConditions | null;
      }>('/weather', {
        params: {
          lat: Number(lat.toFixed(3)),
          lng: Number(lng.toFixed(3)),
        },
        timeout: 6000,
      });
      if (res.data?.weather) {
        return res.data.weather;
      }
    } catch {
      // Fall through to direct Open-Meteo fetch
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${encodeURIComponent(lat.toFixed(3))}` +
        `&longitude=${encodeURIComponent(lng.toFixed(3))}` +
        `&current=temperature_2m,precipitation,wind_speed_10m,weather_code,is_day` +
        `&daily=sunrise,sunset&timezone=auto&forecast_days=1`;
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) return null;
      const data = await response.json();
      const cur = data?.current;
      if (!cur) return null;
      const code = parseWmoCode(cur.weather_code);
      const rawPrecip =
        cur.precipitation === null ||
        cur.precipitation === undefined ||
        cur.precipitation === ''
          ? NaN
          : Number(cur.precipitation);
      const precip = Number.isFinite(rawPrecip) && rawPrecip >= 0 ? rawPrecip : 0;
      const rawTemp =
        cur.temperature_2m === null ||
        cur.temperature_2m === undefined ||
        cur.temperature_2m === ''
          ? NaN
          : Number(cur.temperature_2m);
      const temp = Number.isFinite(rawTemp) ? rawTemp : null;
      const rawWind =
        cur.wind_speed_10m === null ||
        cur.wind_speed_10m === undefined ||
        cur.wind_speed_10m === ''
          ? NaN
          : Number(cur.wind_speed_10m);
      const wind = Number.isFinite(rawWind) && rawWind >= 0 ? rawWind : null;
      const isDay = cur.is_day === 1 ? true : cur.is_day === 0 ? false : null;
      const sunriseIso =
        typeof data?.daily?.sunrise?.[0] === 'string'
          ? data.daily.sunrise[0]
          : null;
      const sunsetIso =
        typeof data?.daily?.sunset?.[0] === 'string'
          ? data.daily.sunset[0]
          : null;
      const { label, multiplier, cautionBanner } = classifyWeatherCode(
        code,
        precip,
      );
      return {
        gridCell: `${lat.toFixed(2)},${lng.toFixed(2)}`,
        temperatureC: temp,
        precipitationMm: precip,
        windSpeedKmh: wind,
        weatherCode: code,
        conditionLabel: label,
        cautionBanner,
        waterloggingMultiplier: multiplier,
        sunriseIso,
        sunsetIso,
        isDay,
        attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)',
        fetchedAt: new Date().toISOString(),
      };
    } catch (err) {
      if (__DEV__) {
        console.warn('[EnvironmentService] getWeather fallback failed:', err);
      }
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * WX-2 / LOC-3: Fetch active unexpired earthquake / Sachet / manual advisories.
   */
  static async getAdvisories(): Promise<AdvisoryItem[]> {
    try {
      const res = await apiClient.get<{
        success: boolean;
        advisories: AdvisoryItem[];
      }>('/advisories', { timeout: 6000 });
      return res.data.advisories || [];
    } catch (err) {
      if (__DEV__) {
        console.warn('[EnvironmentService] getAdvisories failed:', err);
      }
      return [];
    }
  }

  /**
   * MAP-7 / MAP-7b: Nearest OSM safe places + physically verified safe stops.
   */
  static async getNearbySafePlaces(
    lat: number,
    lng: number,
    radius = 5000,
  ): Promise<{ places: SafePlace[]; safeStops: SafeStop[] }> {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { places: [], safeStops: [] };
    }
    const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 5000;
    try {
      const res = await apiClient.get<{
        success: boolean;
        places: SafePlace[];
        safeStops: SafeStop[];
      }>('/safe-places/nearby', {
        params: { lat, lng, radius: safeRadius },
        timeout: 8000,
      });
      return {
        places: res.data.places || [],
        safeStops: res.data.safeStops || [],
      };
    } catch (err) {
      if (__DEV__) {
        console.warn('[EnvironmentService] getNearbySafePlaces failed:', err);
      }
      return { places: [], safeStops: [] };
    }
  }
}
