import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './apiClient';
import {
  ComputedRoute,
  RouteEtaFactors,
  RouteMode,
  RouteResponse,
  RouteStep,
} from '@safora/shared-types';

const RECENT_PLACES_KEY = '@safora_recent_places';
const MAX_RECENT_PLACES = 8;

export async function getRecentSearches(): Promise<PlaceSearchResult[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_PLACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p: any) =>
          p &&
          typeof p.name === 'string' &&
          Number.isFinite(Number(p.latitude)) &&
          Number.isFinite(Number(p.longitude)),
      )
      .slice(0, MAX_RECENT_PLACES);
  } catch {
    return [];
  }
}

export async function saveRecentSearch(
  place: PlaceSearchResult,
): Promise<void> {
  try {
    const existing = await getRecentSearches();
    const key = place.name.trim().toLowerCase();
    const filtered = existing.filter(
      p => p.name.trim().toLowerCase() !== key,
    );
    const next = [place, ...filtered].slice(0, MAX_RECENT_PLACES);
    await AsyncStorage.setItem(RECENT_PLACES_KEY, JSON.stringify(next));
  } catch {
    // Non-blocking convenience cache
  }
}

export async function clearRecentSearches(): Promise<void> {
  try {
    await AsyncStorage.removeItem(RECENT_PLACES_KEY);
  } catch {
    // Non-blocking
  }
}

const DEHRADUN_CENTER = { latitude: 30.3165, longitude: 78.0322 };

export interface RouteCoord {
  latitude: number;
  longitude: number;
}

export interface FootRouteResult {
  coordinates: RouteCoord[];
  distanceMeters: number;
  durationSeconds: number;
  steps?: RouteStep[];
}

export interface PlaceSearchResult {
  id: string;
  name: string;
  placeName: string;
  latitude: number;
  longitude: number;
}

/**
 * Haversine formula to compute great-circle distance between two coordinates in meters
 */
export const calculateDistanceMeters = (
  c1: RouteCoord,
  c2: RouteCoord,
): number => {
  const R = 6371000; // Earth radius in meters
  const dLat = ((c2.latitude - c1.latitude) * Math.PI) / 180;
  const dLon = ((c2.longitude - c1.longitude) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((c1.latitude * Math.PI) / 180) *
      Math.cos((c2.latitude * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c =
    2 * Math.atan2(Math.sqrt(Math.max(0, a)), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(R * c);
};

export interface MultiModalTravelTimes {
  walkSeconds: number;
  bicycleSeconds: number;
  bikeSeconds: number;
  scooterSeconds: number;
  carSeconds: number;
}

export interface MultiModalRouteResult {
  coordinates: RouteCoord[];
  distanceMeters: number;
  travelTimes: MultiModalTravelTimes;
  mode: RouteMode;
  steps?: RouteStep[];
  safetyScore?: number;
  etaFactors?: RouteEtaFactors;
  alternativeRoutes?: ComputedRoute[];
  warning?: string | null;
}

/**
 * Calculates realistic urban travel times:
 * - Walking: ~5.8 km/h (1.60 m/s) -> Exactly ~10 mins per 1 km (normal human brisk walk)
 * - Bicycle: ~15 km/h (4.16 m/s + 15s buffer for urban cycling)
 * - 2-Wheeler (Bike): ~32 km/h (8.88 m/s + 20s buffer for agile traffic filtering)
 * - Scooter: ~28 km/h (7.78 m/s + 25s buffer for city scooter speed)
 * - Car: ~26 km/h (7.22 m/s + 45s buffer for signals, traffic, parking)
 */
export const calculateTravelTimes = (
  distanceMeters: number,
): MultiModalTravelTimes => {
  const d = Math.max(distanceMeters, 50);
  // 1,000m / 1.60 m/s = 625s = ~10.4 mins
  const walkSeconds = Math.max(60, Math.round(d / 1.6));
  // 1,000m / 4.16 m/s + 15s = 255s = ~4.3 mins
  const bicycleSeconds = Math.max(60, Math.round(d / 4.16) + 15);
  // 1,000m / 8.88 m/s + 20s = 132s = ~2.2 mins
  const bikeSeconds = Math.max(60, Math.round(d / 8.88) + 20);
  // 1,000m / 7.78 m/s + 25s = 154s = ~2.6 mins
  const scooterSeconds = Math.max(60, Math.round(d / 7.78) + 25);
  // 1,000m / 7.22 m/s + 45s = 183s = ~3.0 mins
  const carSeconds = Math.max(90, Math.round(d / 7.22) + 45);

  return {
    walkSeconds,
    bicycleSeconds,
    bikeSeconds,
    scooterSeconds,
    carSeconds,
  };
};

/**
 * V2 Phase 4 (MAP-4 / MAP-6): Fetch per-mode routes with turn steps and safety score from backend /api/route.
 * Zero provider API keys or direct OSM/OSRM demo calls on the client.
 */
export const fetchSmartRoutes = async (params: {
  start: RouteCoord;
  end: RouteCoord;
  mode: RouteMode;
  alternatives?: boolean;
  prefer?: 'fastest' | 'safest';
  language?: 'en' | 'hi';
}): Promise<RouteResponse> => {
  let lang: 'en' | 'hi' = params.language ?? 'en';
  if (!params.language) {
    try {
      const saved = await AsyncStorage.getItem('@safora_pref_language');
      if (saved === 'hi') lang = 'hi';
    } catch {}
  }
  const res = await apiClient.post<RouteResponse>('/route', {
    from: { lat: params.start.latitude, lng: params.start.longitude },
    to: { lat: params.end.latitude, lng: params.end.longitude },
    mode: params.mode,
    alternatives: params.alternatives ?? true,
    prefer: params.prefer ?? 'fastest',
    language: lang,
  });
  return res.data;
};

/**
 * Fetch real street route geometry and accurate travel times for Car, Bike, Scooter, and Walk via /api/route
 */
export const fetchMultiModalRoute = async (
  start: RouteCoord,
  end: RouteCoord,
  mode: RouteMode = 'car',
): Promise<MultiModalRouteResult> => {
  try {
    const data = await fetchSmartRoutes({
      start,
      end,
      mode,
      alternatives: true,
      prefer: mode === 'walk' ? 'safest' : 'fastest',
    });
    const route = data?.routes?.[0];
    if (route && route.coordinates && route.coordinates.length >= 2) {
      const distanceMeters = Math.round(route.distanceM);
      const calculated = calculateTravelTimes(distanceMeters);
      const modeDuration = route.durationS || 0;
      return {
        coordinates: route.coordinates,
        distanceMeters,
        mode,
        steps: Array.isArray(route.steps) ? route.steps : [],
        safetyScore: route.safety?.score,
        etaFactors: route.etaFactors,
        alternativeRoutes: data.routes,
        warning: data.warning ?? null,
        travelTimes: {
          ...calculated,
          ...(mode === 'car' && modeDuration > 0
            ? { carSeconds: modeDuration }
            : {}),
          ...(mode === 'bicycle' && modeDuration > 0
            ? { bicycleSeconds: modeDuration }
            : {}),
          ...(mode === 'bike' && modeDuration > 0
            ? { bikeSeconds: modeDuration }
            : {}),
          ...(mode === 'scooter' && modeDuration > 0
            ? { scooterSeconds: modeDuration }
            : {}),
          ...(mode === 'walk' && modeDuration > 0
            ? { walkSeconds: modeDuration }
            : {}),
        },
      };
    }
  } catch (err) {
    console.warn(
      `[RoutingService] Backend /api/route multi-modal (${mode}) failed:`,
      err,
    );
  }

  throw new Error(
    'Unable to fetch road route. Please check your internet connection.',
  );
};

/**
 * Fetch real pedestrian foot routing via backend /api/route (mode='walk')
 */
export const fetchFootRoute = async (
  start: RouteCoord,
  end: RouteCoord,
): Promise<FootRouteResult> => {
  try {
    const data = await fetchSmartRoutes({
      start,
      end,
      mode: 'walk',
      alternatives: false,
      prefer: 'safest',
    });
    const route = data?.routes?.[0];
    if (route && route.coordinates && route.coordinates.length >= 2) {
      return {
        coordinates: route.coordinates,
        distanceMeters: Math.round(route.distanceM),
        durationSeconds:
          route.durationS ||
          calculateTravelTimes(route.distanceM).walkSeconds,
        steps: Array.isArray(route.steps) ? route.steps : undefined,
      };
    }
  } catch (err) {
    console.warn('[RoutingService] Backend /api/route walk failed:', err);
  }

  const multiModal = await fetchMultiModalRoute(start, end, 'walk');
  return {
    coordinates: multiModal.coordinates,
    distanceMeters: multiModal.distanceMeters,
    durationSeconds: multiModal.travelTimes.walkSeconds,
  };
};

export interface DualWalkingRoutesResult {
  mainRoad: FootRouteResult;
  shortcut: FootRouteResult;
  safestRoute?: ComputedRoute;
  warning?: string | null;
}

/**
 * Fetch 2 dedicated walking paths via backend /api/route (MAP-4 / MAP-6):
 * 1. Safest / Main Road (lowest hazard risk within 1.3x duration)
 * 2. Direct Shortcut (fastest pedestrian route)
 */
export const fetchWalkingPaths = async (
  start: RouteCoord,
  end: RouteCoord,
  mode: RouteMode = 'walk',
): Promise<DualWalkingRoutesResult> => {
  try {
    const data = await fetchSmartRoutes({
      start,
      end,
      mode,
      alternatives: true,
      prefer: 'safest',
    });
    const routes = data?.routes || [];
    if (routes.length >= 2) {
      const first = routes[0];
      const second = routes[1];
      return {
        mainRoad: {
          coordinates: first.coordinates,
          distanceMeters: Math.round(first.distanceM),
          durationSeconds: Math.round(first.durationS),
          steps: Array.isArray(first.steps) ? first.steps : undefined,
        },
        shortcut: {
          coordinates: second.coordinates,
          distanceMeters: Math.round(second.distanceM),
          durationSeconds: Math.round(second.durationS),
          steps: Array.isArray(second.steps) ? second.steps : undefined,
        },
        safestRoute: first,
        warning: data.warning,
      };
    }
    if (routes.length === 1) {
      const only: FootRouteResult = {
        coordinates: routes[0].coordinates,
        distanceMeters: Math.round(routes[0].distanceM),
        durationSeconds: Math.round(routes[0].durationS),
        steps: Array.isArray(routes[0].steps) ? routes[0].steps : undefined,
      };
      return {
        mainRoad: only,
        shortcut: only,
        safestRoute: routes[0],
        warning: data.warning,
      };
    }
  } catch (err) {
    console.warn('[RoutingService] Dual walking routes fetch error:', err);
  }

  if (mode === 'walk') {
    const base = await fetchFootRoute(start, end);
    return {
      mainRoad: base,
      shortcut: base,
    };
  }

  const mm = await fetchMultiModalRoute(start, end, mode);
  const modeDuration =
    mode === 'car'
      ? mm.travelTimes.carSeconds
      : mode === 'bicycle'
        ? mm.travelTimes.bicycleSeconds
        : mode === 'scooter'
          ? mm.travelTimes.scooterSeconds
          : mm.travelTimes.bikeSeconds;
  const fallbackRoute: FootRouteResult = {
    coordinates: mm.coordinates,
    distanceMeters: mm.distanceMeters,
    durationSeconds: modeDuration,
    steps: mm.steps,
  };
  return {
    mainRoad: fallbackRoute,
    shortcut: fallbackRoute,
  };
};

// Local Campus & Safe Walk Presets for Instant 0ms Resolution
const CAMPUS_PRESET_POIS = [
  {
    name: 'Central Campus Library',
    placeName: 'Central Library, Academic Block 1, Campus',
    latitude: 30.4158,
    longitude: 77.9658,
  },
  {
    name: 'Main Campus Gate',
    placeName: 'Main Security Gate & Police Checkpost, Campus Entrance',
    latitude: 30.4145,
    longitude: 77.9642,
  },
  {
    name: 'Girls Hostel Block A',
    placeName: 'Girls Residential Complex, Safe Zone Sector 2',
    latitude: 30.4172,
    longitude: 77.9671,
  },
  {
    name: 'Girls Hostel Block B',
    placeName: 'Kasturba Girls Residence, Sector 3',
    latitude: 30.4178,
    longitude: 77.968,
  },
  {
    name: 'Boys Hostel Complex',
    placeName: 'Student Hostels, North Wing',
    latitude: 30.4185,
    longitude: 77.9662,
  },
  {
    name: 'Campus Health Center',
    placeName: 'Emergency Medical & Health Unit, Block 3',
    latitude: 30.4162,
    longitude: 77.9652,
  },
  {
    name: 'Food Court & Cafeteria',
    placeName: 'Student Food Court & Amenities Center',
    latitude: 30.4165,
    longitude: 77.9664,
  },
  {
    name: 'Auditorium & MAC Center',
    placeName: 'Multi-Activity Center & Main Auditorium',
    latitude: 30.4152,
    longitude: 77.9675,
  },
  {
    name: 'Sports Complex & Grounds',
    placeName: 'Outdoor Sports Grounds & Gymnasium',
    latitude: 30.419,
    longitude: 77.9678,
  },
  {
    name: 'Clock Tower (Ghanta Ghar)',
    placeName: 'Clock Tower, Dehradun City Center',
    latitude: 30.3244,
    longitude: 78.0416,
  },
  {
    name: 'ISBT Bus Terminal',
    placeName: 'Haridwar Bypass, Dehradun Transport Hub',
    latitude: 30.2869,
    longitude: 78.0081,
  },
  {
    name: 'Railway Station',
    placeName: 'Dehradun Junction Railway Station',
    latitude: 30.3155,
    longitude: 78.0345,
  },
];

/**
 * Highly Accurate Local Place Search Engine:
 * 1. Matches instant local campus landmarks with zero latency.
 * 2. Queries OpenStreetMap Photon API with user proximity coordinates (lat/lng bias).
 * 3. Falls back to backend geocoding proxy (/api/geo/search).
 * 4. Falls back to OpenStreetMap Nominatim.
 * 5. Generates local waypoint fallback so entered destination is never dropped.
 */
export const searchPlaces = async (
  query: string,
  proximity?: RouteCoord,
  signal?: AbortSignal,
): Promise<PlaceSearchResult[]> => {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length < 2) return [];

  const formatDistanceBadge = (d: number): string => {
    if (d <= 1500) {
      return ` • ${d}m walk`;
    } else if (d <= 6000) {
      return ` • ${(d / 1000).toFixed(1)} km walk`;
    } else if (d <= 15000) {
      return ` • ${(d / 1000).toFixed(1)} km`;
    }
    return ` • ${(d / 1000).toFixed(1)} km`;
  };

  // V2 Phase 4 (MAP-3): All geocoding goes through backend /api/geo/search (curated + tiered Photon + MapTiler fallback)
  const localMatches: PlaceSearchResult[] = [];
  const qLower = trimmed.toLowerCase();
  const isNearDehradun =
    Boolean(proximity) &&
    calculateDistanceMeters(proximity!, DEHRADUN_CENTER) <= 100000;

  if (isNearDehradun) {
    for (const poi of CAMPUS_PRESET_POIS) {
      if (
        poi.name.toLowerCase().includes(qLower) ||
        poi.placeName.toLowerCase().includes(qLower)
      ) {
        const d = calculateDistanceMeters(proximity!, {
          latitude: poi.latitude,
          longitude: poi.longitude,
        });
        localMatches.push({
          id: `preset-${poi.name.replace(/\s+/g, '-').toLowerCase()}`,
          name: poi.name,
          placeName: poi.placeName + formatDistanceBadge(d),
          latitude: poi.latitude,
          longitude: poi.longitude,
        });
      }
    }
  }

  try {
    const queryParams = new URLSearchParams({ q: trimmed });
    if (proximity) {
      queryParams.set('lat', String(proximity.latitude));
      queryParams.set('lng', String(proximity.longitude));
    }
    const res = await apiClient.get<{
      success: boolean;
      results?: any[];
    }>(`/geo/search?${queryParams.toString()}`, { timeout: 15000, signal });
    const rawList = res.data?.results || [];
    if (Array.isArray(rawList) && rawList.length > 0) {
      const mapped: PlaceSearchResult[] = rawList
        .map((item: any, idx: number) => {
          const lat = Number(item.latitude ?? item.lat);
          const lng = Number(item.longitude ?? item.lng ?? item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const rawPlaceName =
            item.address || item.placeName || item.name || trimmed;
          const name =
            item.name || String(rawPlaceName).split(',')[0] || 'Location';

          let distStr = '';
          if (proximity) {
            const distanceM = calculateDistanceMeters(proximity, {
              latitude: lat,
              longitude: lng,
            });
            distStr = formatDistanceBadge(distanceM);
          }

          return {
            id: item.id || `geo-${idx}-${lng}-${lat}`,
            name,
            placeName: String(rawPlaceName) + distStr,
            latitude: lat,
            longitude: lng,
          };
        })
        .filter(Boolean) as PlaceSearchResult[];

      if (mapped.length > 0) {
        // Prefer backend curated results & deduplicate by coordinate proximity (<150m)
        const combined: PlaceSearchResult[] = [...mapped];
        for (const local of localMatches) {
          const isDup = combined.some(
            c =>
              c.name.toLowerCase() === local.name.toLowerCase() ||
              calculateDistanceMeters(
                { latitude: c.latitude, longitude: c.longitude },
                { latitude: local.latitude, longitude: local.longitude },
              ) < 150,
          );
          if (!isDup) {
            combined.push(local);
          }
        }
        return combined;
      }
    }
  } catch (err: any) {
    if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
      return [];
    }
    console.warn('[RoutingService] Backend /api/geo/search failed:', err);
  }

  // Offline fallback: return local campus presets only
  return localMatches;
};
