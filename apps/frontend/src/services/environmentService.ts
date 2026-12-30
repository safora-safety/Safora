import { apiClient } from './api';

export interface AdvisoryRecord {
  id: number;
  source: 'usgs' | 'sachet' | 'manual' | string;
  externalId: string | null;
  event: string | null;
  severity: 'minor' | 'moderate' | 'severe' | 'extreme';
  urgency: 'past' | 'future' | 'expected' | 'immediate';
  headline: string;
  description: string | null;
  centerLat: number | null;
  centerLng: number | null;
  radiusKm: number | null;
  effectiveAt: string;
  expiresAt: string;
}

export interface CreateAdvisoryInput {
  headline: string;
  description?: string | null;
  event?: string;
  severity?: 'minor' | 'moderate' | 'severe' | 'extreme';
  urgency?: 'past' | 'future' | 'expected' | 'immediate';
  centerLat?: number | null;
  centerLng?: number | null;
  radiusKm?: number | null;
  durationHours?: number;
}

export interface SafePlaceRecord {
  id: number;
  type:
    | 'police'
    | 'hospital'
    | 'clinic'
    | 'pharmacy'
    | 'shop_24h'
    | 'fire_station'
    | 'fuel'
    | 'transit'
    | string;
  name: string;
  phone: string | null;
  openingHours: string | null;
  latitude: number;
  longitude: number;
  distanceMeters?: number;
  isVerifiedStop?: false;
}

export interface SafeStopRecord {
  id: number;
  name: string;
  category: string | null;
  address: string | null;
  phone: string | null;
  openingHours: string | null;
  helpNote: string | null;
  latitude: number;
  longitude: number;
  distanceMeters?: number;
  isActive: boolean;
  verifiedAt: string | null;
  isVerifiedStop: true;
}

export interface CreateSafeStopInput {
  name: string;
  category?: string | null;
  address?: string | null;
  phone?: string | null;
  openingHours?: string | null;
  helpNote?: string | null;
  latitude: number;
  longitude: number;
}

export interface UpdateSafeStopInput {
  name?: string;
  category?: string | null;
  address?: string | null;
  phone?: string | null;
  openingHours?: string | null;
  helpNote?: string | null;
  latitude?: number;
  longitude?: number;
  isActive?: boolean;
}

export interface PlaceAuditsSummary {
  available: boolean;
  auditCount: number;
  overallScore: number | null;
  factors: {
    lighting: number | null;
    openness: number | null;
    visibility: number | null;
    crowd: number | null;
    security: number | null;
    walkpath: number | null;
    publicTransport: number | null;
    genderUsage: number | null;
    feeling: number | null;
  } | null;
}

export const environmentService = {
  async getAdvisories(): Promise<AdvisoryRecord[]> {
    const response = await apiClient.get<{ success: boolean; advisories: AdvisoryRecord[] }>(
      '/advisories',
    );
    return response.data.advisories || [];
  },

  async createAdvisory(data: CreateAdvisoryInput): Promise<AdvisoryRecord> {
    const response = await apiClient.post<{ success: boolean; advisory: AdvisoryRecord }>(
      '/advisories',
      data,
    );
    return response.data.advisory;
  },

  async deleteAdvisory(id: number | string): Promise<void> {
    await apiClient.delete(`/advisories/${id}`);
  },

  async getNearbySafePlaces(
    lat: number,
    lng: number,
    radius: number = 2000,
    includeInactive: boolean = false,
  ): Promise<{ places: SafePlaceRecord[]; safeStops: SafeStopRecord[] }> {
    const params = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
      radius: String(radius),
      ...(includeInactive ? { includeInactive: 'true' } : {}),
    });
    const response = await apiClient.get<{
      success: boolean;
      places: SafePlaceRecord[];
      safeStops: SafeStopRecord[];
    }>(`/safe-places/nearby?${params.toString()}`);
    return {
      places: response.data.places || [],
      safeStops: response.data.safeStops || [],
    };
  },

  async createSafeStop(data: CreateSafeStopInput): Promise<SafeStopRecord> {
    const response = await apiClient.post<{ success: boolean; safeStop: SafeStopRecord }>(
      '/safe-places/stops',
      data,
    );
    return response.data.safeStop;
  },

  async updateSafeStop(id: number | string, data: UpdateSafeStopInput): Promise<SafeStopRecord> {
    const response = await apiClient.patch<{ success: boolean; safeStop: SafeStopRecord }>(
      `/safe-places/stops/${id}`,
      data,
    );
    return response.data.safeStop;
  },

  async getPlaceAuditsSummary(
    lat: number,
    lng: number,
    radius: number = 1000,
  ): Promise<PlaceAuditsSummary> {
    try {
      const params = new URLSearchParams({
        lat: String(lat),
        lng: String(lng),
        radius: String(radius),
      });
      const response = await apiClient.get<{
        success: boolean;
        summary?: {
          auditCount?: number;
          overallScore?: number | null;
          factors?: PlaceAuditsSummary['factors'];
        };
      }>(`/place-audits/summary?${params.toString()}`);
      const summary = response.data.summary;
      return {
        available: true,
        auditCount: Number(summary?.auditCount ?? 0),
        overallScore: summary?.overallScore != null ? Number(summary.overallScore) : null,
        factors: summary?.factors ?? null,
      };
    } catch {
      return {
        available: false,
        auditCount: 0,
        overallScore: null,
        factors: null,
      };
    }
  },
};
