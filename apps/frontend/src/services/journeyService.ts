import { apiClient } from './api';

export interface ActiveJourney {
  id: string | number;
  userId: string | number;
  userName?: string;
  userPhone?: string;
  userEmail?: string;
  origin: { latitude: number; longitude: number; name?: string };
  destination: { latitude: number; longitude: number; name?: string };
  currentLocation?: { latitude: number; longitude: number };
  lastLocation?: { latitude: number; longitude: number };
  plannedRoute?: Array<{ latitude: number; longitude: number } | [number, number]> | null;
  status: 'active' | 'completed' | 'cancelled' | 'deviated';
  mode?: 'walk' | 'bicycle' | 'bike' | 'scooter' | 'car';
  type?: 'safe_walk' | 'walk_with_me';
  startedAt: string;
  endedAt?: string | null;
  expectedArrivalAt?: string;
  expectedDurationMins?: number;
  deviatedAt?: string | null;
  battery?: number | null;
  speed?: number | null;
  isSimulated?: boolean;
}

function normalizeJourney(raw: any): ActiveJourney {
  const originLat = raw.origin?.latitude ?? raw.origin_lat;
  const originLng = raw.origin?.longitude ?? raw.origin_lng;
  const destLat = raw.destination?.latitude ?? raw.destination_lat;
  const destLng = raw.destination?.longitude ?? raw.destination_lng;
  const lastLat = raw.lastLocation?.latitude ?? raw.currentLocation?.latitude ?? raw.last_lat;
  const lastLng = raw.lastLocation?.longitude ?? raw.currentLocation?.longitude ?? raw.last_lng;

  const normalized: ActiveJourney = {
    id: raw.id,
    userId: raw.userId ?? raw.user_id,
    userName: raw.userName ?? raw.user_name,
    userPhone: raw.userPhone ?? raw.user_phone,
    userEmail: raw.userEmail ?? raw.user_email,
    origin: raw.origin ?? {
      latitude: Number(originLat),
      longitude: Number(originLng),
      name: raw.origin_name ?? undefined,
    },
    destination: raw.destination ?? {
      latitude: Number(destLat),
      longitude: Number(destLng),
      name: raw.destination_name ?? undefined,
    },
    currentLocation:
      raw.currentLocation ??
      (lastLat != null && lastLng != null
        ? { latitude: Number(lastLat), longitude: Number(lastLng) }
        : undefined),
    lastLocation:
      raw.lastLocation ??
      (lastLat != null && lastLng != null
        ? { latitude: Number(lastLat), longitude: Number(lastLng) }
        : undefined),
    plannedRoute: raw.plannedRoute ?? raw.planned_route ?? null,
    status: raw.status,
    mode: raw.mode || 'walk',
    type: raw.type || 'safe_walk',
    startedAt: raw.startedAt ?? raw.started_at,
    endedAt: raw.endedAt ?? raw.ended_at ?? null,
    expectedArrivalAt: raw.expectedArrivalAt ?? raw.expected_arrival_at,
    expectedDurationMins: raw.expectedDurationMins ?? raw.expected_duration_mins,
    deviatedAt: raw.deviatedAt ?? raw.deviated_at ?? null,
    battery: raw.battery ?? null,
    speed: raw.speed ?? null,
    isSimulated: raw.isSimulated ?? raw.is_simulated,
  };
  return normalized;
}

export const journeyService = {
  // Live fetch active journeys (status IN active, deviated)
  async getActiveJourneys(): Promise<ActiveJourney[]> {
    const res = await apiClient.get<{ success: boolean; journeys: ActiveJourney[] }>(
      '/journeys/active'
    );
    return (res.data?.journeys || []).map(normalizeJourney);
  },

  // Live fetch all walks with optional status filtering (completed, cancelled, active, deviated)
  async getAllJourneys(status?: string): Promise<ActiveJourney[]> {
    const query = status && status !== 'all' ? `?status=${status}&limit=100` : '?limit=100';
    const res = await apiClient.get<{ success: boolean; journeys: ActiveJourney[] }>(
      `/journeys${query}`
    );
    return (res.data?.journeys || []).map(normalizeJourney);
  },

  // Staff action: update walk status (completed, cancelled, deviated, active)
  async updateStatus(
    journeyId: string | number,
    status: 'active' | 'deviated' | 'completed' | 'cancelled'
  ): Promise<ActiveJourney> {
    const res = await apiClient.patch<{ success: boolean; journey: any }>(
      `/journeys/${journeyId}/status`,
      { status }
    );
    return normalizeJourney(res.data?.journey || { id: journeyId, status });
  },

  // Fetch current backend corridor deviation sensitivity threshold
  async getCorridorConfig(): Promise<number> {
    const res = await apiClient.get<{ success: boolean; deviationThresholdMeters: number }>(
      '/journeys/config/corridor'
    );
    return res.data?.deviationThresholdMeters ?? 150;
  },

  // Admin action: configure live corridor deviation sensitivity threshold
  async updateCorridorConfig(deviationThresholdMeters: number): Promise<number> {
    const res = await apiClient.patch<{ success: boolean; deviationThresholdMeters: number }>(
      '/journeys/config/corridor',
      { deviationThresholdMeters }
    );
    return res.data?.deviationThresholdMeters || deviationThresholdMeters;
  },
};
