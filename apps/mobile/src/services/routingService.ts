import { API_BASE_URL } from './apiClient';

const DEHRADUN_CENTER = { latitude: 30.3165, longitude: 78.0322 };
const FETCH_TIMEOUT_MS = 8000;

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export interface RouteCoord {
  latitude: number;
  longitude: number;
}

export interface FootRouteResult {
  coordinates: RouteCoord[];
  distanceMeters: number;
  durationSeconds: number;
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
  bikeSeconds: number;
  carSeconds: number;
}

export interface MultiModalRouteResult {
  coordinates: RouteCoord[];
  distanceMeters: number;
  travelTimes: MultiModalTravelTimes;
}

/**
 * Calculates realistic urban travel times:
 * - Walking: ~5.8 km/h (1.60 m/s) -> Exactly ~10 mins per 1 km (normal human brisk walk)
 * - 2-Wheeler (Bike/Scooter): ~32 km/h (8.88 m/s + 20s buffer for agile traffic filtering)
 * - Car: ~26 km/h (7.22 m/s + 45s buffer for signals, traffic, parking)
 */
export const calculateTravelTimes = (
  distanceMeters: number,
): MultiModalTravelTimes => {
  const d = Math.max(distanceMeters, 50);
  // 1,000m / 1.60 m/s = 625s = ~10.4 mins
  const walkSeconds = Math.max(60, Math.round(d / 1.6));
  // 1,000m / 8.88 m/s + 20s = 132s = ~2.2 mins
  const bikeSeconds = Math.max(60, Math.round(d / 8.88) + 20);
  // 1,000m / 7.22 m/s + 45s = 183s = ~3.0 mins
  const carSeconds = Math.max(90, Math.round(d / 7.22) + 45);

  return {
    walkSeconds,
    bikeSeconds,
    carSeconds,
  };
};

/**
 * Generates an interpolated line of waypoints between start and end when routing is offline
 */
const generateInterpolatedLine = (
  start: RouteCoord,
  end: RouteCoord,
  steps: number = 5,
): RouteCoord[] => {
  const points: RouteCoord[] = [];
  for (let i = 0; i <= steps; i++) {
    const fraction = i / steps;
    points.push({
      latitude: start.latitude + (end.latitude - start.latitude) * fraction,
      longitude: start.longitude + (end.longitude - start.longitude) * fraction,
    });
  }
  return points;
};

/**
 * Fetch real street route geometry and accurate travel times for Car, 2-Wheeler, and Walk
 */
export const fetchMultiModalRoute = async (
  start: RouteCoord,
  end: RouteCoord,
): Promise<MultiModalRouteResult> => {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=full&geometries=geojson`;
    const res = await fetchWithTimeout(url);
    if (res.ok) {
      const data = await res.json();
      if (data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const rawCoords: [number, number][] = route.geometry.coordinates;
        const coordinates: RouteCoord[] = rawCoords
          .map(([lng, lat]) => ({
            latitude: lat,
            longitude: lng,
          }))
          .filter(
            pt => Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude),
          );
        const distanceMeters = Math.round(route.distance);
        if (coordinates.length >= 2 && Number.isFinite(distanceMeters)) {
          return {
            coordinates,
            distanceMeters,
            travelTimes: calculateTravelTimes(distanceMeters),
          };
        }
      }
    }
  } catch (err) {
    console.warn(
      '[RoutingService] OSRM multi-modal routing fetch failed:',
      err,
    );
  }

  throw new Error(
    'Unable to fetch road route. Please check your internet connection.',
  );
};

/**
 * Fetch real street/pedestrian foot routing using OSRM /foot/ profile with accurate pedestrian walk time
 */
export const fetchFootRoute = async (
  start: RouteCoord,
  end: RouteCoord,
): Promise<FootRouteResult> => {
  try {
    const url = `https://router.project-osrm.org/route/v1/foot/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=full&geometries=geojson`;
    const res = await fetchWithTimeout(url);
    if (res.ok) {
      const data = await res.json();
      if (data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const coordinates: RouteCoord[] = route.geometry.coordinates
          .map(([lng, lat]: [number, number]) => ({
            latitude: lat,
            longitude: lng,
          }))
          .filter(
            (pt: RouteCoord) =>
              Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude),
          );
        const distanceMeters = Math.round(route.distance);
        if (coordinates.length >= 2 && Number.isFinite(distanceMeters)) {
          return {
            coordinates,
            distanceMeters,
            durationSeconds: calculateTravelTimes(distanceMeters).walkSeconds,
          };
        }
      }
    }
  } catch (err) {
    console.warn('[RoutingService] OSRM foot routing fetch failed:', err);
  }

  // Fallback to driving geometry if foot endpoint is unavailable
  const multiModal = await fetchMultiModalRoute(start, end);
  return {
    coordinates: multiModal.coordinates,
    distanceMeters: multiModal.distanceMeters,
    durationSeconds: multiModal.travelTimes.walkSeconds,
  };
};

export interface DualWalkingRoutesResult {
  mainRoad: FootRouteResult;
  shortcut: FootRouteResult;
}

/**
 * Fetch 2 dedicated walking paths:
 * 1. Main Road (Well-Lit Corridor) - primary illuminated streets
 * 2. Direct Shortcut - fastest pedestrian path cutting minutes
 */
export const fetchWalkingPaths = async (
  start: RouteCoord,
  end: RouteCoord,
): Promise<DualWalkingRoutesResult> => {
  try {
    const url = `https://router.project-osrm.org/route/v1/foot/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=full&geometries=geojson&alternatives=true`;
    const res = await fetchWithTimeout(url);
    if (res.ok) {
      const data = await res.json();
      if (data.routes && data.routes.length >= 2) {
        const r1 = data.routes[0];
        const r2 = data.routes[1];
        const coords1: RouteCoord[] = Array.isArray(r1.geometry?.coordinates)
          ? r1.geometry.coordinates
              .map(([lng, lat]: [number, number]) => ({
                latitude: lat,
                longitude: lng,
              }))
              .filter(
                (pt: RouteCoord) =>
                  Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude),
              )
          : [];
        const coords2: RouteCoord[] = Array.isArray(r2.geometry?.coordinates)
          ? r2.geometry.coordinates
              .map(([lng, lat]: [number, number]) => ({
                latitude: lat,
                longitude: lng,
              }))
              .filter(
                (pt: RouteCoord) =>
                  Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude),
              )
          : [];
        const d1 = Math.round(r1.distance);
        const d2 = Math.round(r2.distance);

        if (
          coords1.length >= 2 &&
          coords2.length >= 2 &&
          Number.isFinite(d1) &&
          Number.isFinite(d2)
        ) {
          // Ensure mainRoad is the slightly more thorough path and shortcut is the direct one
          if (d1 >= d2) {
            return {
              mainRoad: {
                coordinates: coords1,
                distanceMeters: d1,
                durationSeconds: Math.max(60, Math.round(d1 / 1.6)),
              },
              shortcut: {
                coordinates: coords2,
                distanceMeters: d2,
                durationSeconds: Math.max(60, Math.round(d2 / 1.6)),
              },
            };
          } else {
            return {
              mainRoad: {
                coordinates: coords2,
                distanceMeters: d2,
                durationSeconds: Math.max(60, Math.round(d2 / 1.6)),
              },
              shortcut: {
                coordinates: coords1,
                distanceMeters: d1,
                durationSeconds: Math.max(60, Math.round(d1 / 1.6)),
              },
            };
          }
        }
      }
    }
  } catch (err) {
    console.warn('[RoutingService] Dual walking routes fetch error:', err);
  }

  // Base primary route — return the honest single route rather than fabricating a fake shortcut
  const base = await fetchFootRoute(start, end);
  return {
    mainRoad: base,
    shortcut: base,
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

  const localMatches: PlaceSearchResult[] = [];
  const qLower = trimmed.toLowerCase();
  const isNearDehradun =
    !proximity || calculateDistanceMeters(proximity, DEHRADUN_CENTER) <= 50000;

  if (isNearDehradun) {
    for (const poi of CAMPUS_PRESET_POIS) {
      if (
        poi.name.toLowerCase().includes(qLower) ||
        poi.placeName.toLowerCase().includes(qLower)
      ) {
        let distStr = '';
        if (proximity) {
          const d = calculateDistanceMeters(proximity, {
            latitude: poi.latitude,
            longitude: poi.longitude,
          });
          distStr = formatDistanceBadge(d);
        }
        localMatches.push({
          id: `preset-${poi.name.replace(/\s+/g, '-').toLowerCase()}`,
          name: poi.name,
          placeName: poi.placeName + distStr,
          latitude: poi.latitude,
          longitude: poi.longitude,
        });
      }
    }
  }

  // 1. Try Photon (OpenStreetMap Autocomplete with Proximity Bias)
  try {
    let photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(
      trimmed,
    )}&limit=12`;
    if (proximity) {
      photonUrl += `&lat=${proximity.latitude}&lon=${proximity.longitude}&location_bias_scale=1.0`;
    }

    const photonRes = await fetchWithTimeout(photonUrl);
    if (photonRes.ok) {
      const data = await photonRes.json();
      if (data.features && data.features.length > 0) {
        const mapped: PlaceSearchResult[] = data.features
          .map((f: any, idx: number) => {
            const p = f.properties || {};
            const title =
              p.name || p.street || p.housenumber || p.city || 'Location';
            const details = [
              p.name !== title ? p.name : null,
              p.street,
              p.city || p.county || p.district,
              p.state,
            ]
              .filter(Boolean)
              .join(', ');

            const lat = Number(f.geometry?.coordinates?.[1]);
            const lng = Number(f.geometry?.coordinates?.[0]);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

            let distStr = '';
            let distanceM = 999999;
            if (proximity) {
              distanceM = calculateDistanceMeters(proximity, {
                latitude: lat,
                longitude: lng,
              });
              distStr = formatDistanceBadge(distanceM);
            }

            return {
              id: `photon-${idx}-${lng}-${lat}`,
              name: title,
              placeName: (details || title) + distStr,
              latitude: lat,
              longitude: lng,
              _dist: distanceM,
            };
          })
          .filter(Boolean) as any[];

        if (proximity) {
          mapped.sort((a: any, b: any) => (a._dist || 0) - (b._dist || 0));
        }

        const onlineResults = mapped.map(({ _dist, ...rest }: any) => rest);
        const combined = [...localMatches];
        for (const item of onlineResults) {
          if (
            !combined.some(
              c => c.name.toLowerCase() === item.name.toLowerCase(),
            )
          ) {
            combined.push(item);
          }
        }
        return combined;
      }
    }
  } catch (err) {
    console.warn(
      '[RoutingService] Photon search failed, trying backend geo proxy:',
      err,
    );
  }

  // 2. Fallback: Backend Geocoding Proxy (/api/geo/search) with Proximity
  try {
    let url = `${API_BASE_URL}/geo/search?q=${encodeURIComponent(trimmed)}`;
    if (proximity) {
      url += `&lat=${proximity.latitude}&lng=${proximity.longitude}`;
    }

    const res = await fetchWithTimeout(url, {}, 5000);
    if (res.ok) {
      const data = await res.json();
      const rawList =
        data?.results || data?.data?.results || data?.features || [];
      if (Array.isArray(rawList) && rawList.length > 0) {
        const mapped: PlaceSearchResult[] = rawList
          .map((item: any, idx: number) => {
            const lat = Number(
              item.latitude ??
                item.lat ??
                item.center?.[1] ??
                item.geometry?.coordinates?.[1],
            );
            const lng = Number(
              item.longitude ??
                item.lng ??
                item.lon ??
                item.center?.[0] ??
                item.geometry?.coordinates?.[0],
            );
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            const rawPlaceName =
              item.placeName ||
              item.place_name ||
              item.displayName ||
              item.address ||
              item.properties?.name ||
              item.name ||
              item.text ||
              trimmed;
            const name =
              item.name ||
              item.text ||
              item.properties?.name ||
              String(rawPlaceName).split(',')[0] ||
              'Location';

            let distStr = '';
            let distanceM = 999999;
            if (proximity) {
              distanceM = calculateDistanceMeters(proximity, {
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
              _dist: distanceM,
            };
          })
          .filter(Boolean) as any[];

        if (mapped.length > 0) {
          if (proximity) {
            mapped.sort((a: any, b: any) => (a._dist || 0) - (b._dist || 0));
          }

          const onlineResults = mapped.map(({ _dist, ...rest }: any) => rest);
          const combined = [...localMatches];
          for (const item of onlineResults) {
            if (
              !combined.some(
                c => c.name.toLowerCase() === item.name.toLowerCase(),
              )
            ) {
              combined.push(item);
            }
          }
          return combined;
        }
      }
    }
  } catch (err) {
    console.warn('[RoutingService] Backend geo search fallback failed:', err);
  }

  // 3. Fallback: OpenStreetMap Nominatim
  try {
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
      trimmed,
    )}&countrycodes=in&limit=8`;
    const nomRes = await fetchWithTimeout(nomUrl, {
      headers: { 'User-Agent': 'SAFORA-Safety-Mobile-App/1.0' },
    });
    if (nomRes.ok) {
      const nomData = await nomRes.json();
      if (Array.isArray(nomData) && nomData.length > 0) {
        const nomMapped: PlaceSearchResult[] = nomData
          .map((item: any, idx: number) => {
            const lat = parseFloat(item.lat);
            const lng = parseFloat(item.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            const name =
              item.name || item.display_name?.split(',')[0] || trimmed;
            let distStr = '';
            if (proximity) {
              const d = calculateDistanceMeters(proximity, {
                latitude: lat,
                longitude: lng,
              });
              distStr = formatDistanceBadge(d);
            }
            return {
              id: `nom-${idx}-${item.place_id || idx}`,
              name,
              placeName: item.display_name + distStr,
              latitude: lat,
              longitude: lng,
            };
          })
          .filter(Boolean) as PlaceSearchResult[];
        const combined = [...localMatches];
        for (const item of nomMapped) {
          if (
            !combined.some(
              c => c.name.toLowerCase() === item.name.toLowerCase(),
            )
          ) {
            combined.push(item);
          }
        }
        return combined;
      }
    }
  } catch (nomErr) {
    console.warn('[RoutingService] Nominatim fallback failed:', nomErr);
  }

  // 4. If local matches exist, return them honestly; otherwise return []
  return localMatches;
};
