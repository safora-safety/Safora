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
   * WX-1: Soft-failing weather fetch (returns null on error so UI stays calm).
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
      return res.data.weather ?? null;
    } catch {
      return null;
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
    radius = 2000,
  ): Promise<{ places: SafePlace[]; safeStops: SafeStop[] }> {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { places: [], safeStops: [] };
    }
    const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 2000;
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
