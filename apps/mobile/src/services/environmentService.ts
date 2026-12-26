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

function wmoCodeToCondition(code: number): string {
  if (code === 0) return 'Clear';
  if (code <= 3) return 'Partly Cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code >= 61 && code <= 67) return 'Rain';
  if (code >= 71 && code <= 77) return 'Snow';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 85 && code <= 86) return 'Snow Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Cloudy';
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
    } catch {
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
        `&current=temperature_2m,precipitation,wind_speed_10m,weather_code`;
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) return null;
      const data = await response.json();
      const cur = data?.current;
      if (!cur) return null;
      const code = Number(cur.weather_code ?? 0);
      const precip = Number(cur.precipitation ?? 0);
      const temp = Number(cur.temperature_2m);
      const wind = Number(cur.wind_speed_10m);
      const heavyRain = precip >= 7.5 || code >= 95;
      return {
        gridCell: `${lat.toFixed(2)},${lng.toFixed(2)}`,
        temperatureC: Number.isFinite(temp) ? temp : null,
        precipitationMm: Number.isFinite(precip) ? precip : 0,
        windSpeedKmh: Number.isFinite(wind) ? wind : null,
        weatherCode: Number.isFinite(code) ? code : 0,
        conditionLabel: wmoCodeToCondition(code),
        cautionBanner: heavyRain
          ? 'Heavy rain expected — waterlogging risk is elevated.'
          : null,
        waterloggingMultiplier: heavyRain ? 1.5 : 1.0,
        attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)',
        fetchedAt: new Date().toISOString(),
      };
    } catch {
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
    } catch {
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
    } catch {
      return { places: [], safeStops: [] };
    }
  }
}
