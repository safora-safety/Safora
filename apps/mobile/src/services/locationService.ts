import { PermissionsAndroid, Platform } from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL } from './apiClient';

export interface LocationCoordinates {
  latitude: number;
  longitude: number;
  accuracy?: number;
  speed?: number | null;
  areaName: string;
  isLive: boolean;
}

const LAST_KNOWN_LOCATION_KEY = '@safora_last_known_location';

// Default universal fallback
export const DEFAULT_COORDINATES: LocationCoordinates = {
  latitude: 30.3165,
  longitude: 78.0322,
  accuracy: 10,
  areaName: 'Dehradun, Uttarakhand',
  isLive: false,
};

// Backwards compatibility alias
export const CAMPUS_COORDINATES = DEFAULT_COORDINATES;

const reverseGeocodeCache = new Map<string, { ts: number; label: string }>();
const REVERSE_CACHE_TTL_MS = 10 * 60 * 1000;
const REVERSE_CACHE_MAX = 50;

export async function reverseGeocode(
  latitude: number,
  longitude: number,
): Promise<string> {
  const fallbackLabel = `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
  const cacheKey = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < REVERSE_CACHE_TTL_MS) {
    return cached.label;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7500);
  const storeAndReturn = (label: string) => {
    if (label && label !== fallbackLabel) {
      reverseGeocodeCache.delete(cacheKey);
      reverseGeocodeCache.set(cacheKey, { ts: Date.now(), label });
      if (reverseGeocodeCache.size > REVERSE_CACHE_MAX) {
        const oldest = reverseGeocodeCache.keys().next().value;
        if (oldest) reverseGeocodeCache.delete(oldest);
      }
    }
    return label;
  };
  try {
    const res = await fetch(
      `${API_BASE_URL}/geo/reverse?lat=${latitude}&lng=${longitude}`,
      { signal: controller.signal },
    );
    if (!res.ok) return fallbackLabel;
    const data = await res.json();
    const structuredPlace: string =
      typeof data?.placeName === 'string' ? data.placeName.trim() : '';
    const structuredLocality: string =
      typeof data?.locality === 'string' ? data.locality.trim() : '';
    const structuredRoad: string =
      typeof data?.road === 'string' ? data.road.trim() : '';

    if (structuredPlace) {
      if (
        structuredLocality &&
        structuredLocality.toLowerCase() !== structuredPlace.toLowerCase()
      ) {
        return storeAndReturn(`${structuredPlace}, ${structuredLocality}`);
      }
      if (
        structuredRoad &&
        structuredRoad.toLowerCase() !== structuredPlace.toLowerCase()
      ) {
        return storeAndReturn(`${structuredPlace}, ${structuredRoad}`);
      }
      return storeAndReturn(structuredPlace);
    }

    const rawName: string | undefined =
      data?.address ||
      data?.placeName ||
      data?.place_name ||
      data?.displayName ||
      data?.data?.address ||
      data?.data?.placeName ||
      data?.data?.place_name ||
      data?.features?.[0]?.place_name ||
      data?.features?.[0]?.text;
    if (typeof rawName === 'string' && rawName.trim().length > 0) {
      const parts = rawName.split(',').map(p => p.trim()).filter(Boolean);
      if (parts.length > 2) {
        return storeAndReturn(`${parts[0]}, ${parts[1]}`);
      }
      return storeAndReturn(parts.join(', '));
    }
    return fallbackLabel;
  } catch {
    return fallbackLabel;
  } finally {
    clearTimeout(timeout);
  }
}

export async function hasLocationPermission(): Promise<boolean> {
  if (Platform.OS === 'ios') {
    return true;
  }
  if (Platform.OS === 'android') {
    try {
      const [fine, coarse] = await Promise.all([
        PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
        ),
        PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
        ),
      ]);
      return Boolean(fine || coarse);
    } catch {
      return false;
    }
  }
  return false;
}

let pendingLocationPermission: Promise<boolean> | null = null;
let pendingNotifWithLocation = false;
let notifWithLocationAttempted = false;

/**
 * Allows App.tsx to opt the very first startup Location permission request into
 * bundling POST_NOTIFICATIONS (Android 13+) inside the SAME atomic requestMultiple()
 * call so child tabs calling getCurrentCoordinates() on mount can never race ahead
 * and suppress the Notification permission dialog.
 */
export function setIncludeNotificationsInStartupPrompt(enabled: boolean): void {
  pendingNotifWithLocation = enabled;
}

export async function requestLocationPermission(): Promise<boolean> {
  if (Platform.OS === 'ios') {
    Geolocation.requestAuthorization();
    return true;
  }

  if (Platform.OS === 'android') {
    if (pendingLocationPermission) {
      return pendingLocationPermission;
    }

    pendingLocationPermission = (async () => {
      try {
        const shouldCheckNotif =
          pendingNotifWithLocation &&
          !notifWithLocationAttempted &&
          Number(Platform.Version) >= 33;

        const [alreadyFine, alreadyCoarse, alreadyNotif] = await Promise.all([
          PermissionsAndroid.check(
            PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          ),
          PermissionsAndroid.check(
            PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
          ),
          shouldCheckNotif
            ? PermissionsAndroid.check(
                PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
              )
            : Promise.resolve(true),
        ]);

        const needLocation = !alreadyFine && !alreadyCoarse;
        const needNotif = shouldCheckNotif && !alreadyNotif;

        if (!needLocation && !needNotif) {
          if (shouldCheckNotif) {
            notifWithLocationAttempted = true;
          }
          return true;
        }

        const toRequest: Array<
          | typeof PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
          | typeof PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
          | typeof PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION
        > = [];
        if (needNotif) {
          toRequest.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        }
        if (needLocation) {
          toRequest.push(
            PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
            PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
          );
        }

        const results = await PermissionsAndroid.requestMultiple(toRequest);
        if (needNotif) {
          notifWithLocationAttempted = true;
        }
        if (!needLocation) {
          return true;
        }
        return (
          results[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] ===
            PermissionsAndroid.RESULTS.GRANTED ||
          results[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION] ===
            PermissionsAndroid.RESULTS.GRANTED
        );
      } catch {
        return false;
      } finally {
        pendingLocationPermission = null;
      }
    })();

    return pendingLocationPermission;
  }

  return false;
}

const saveLastKnown = async (
  loc: LocationCoordinates,
  options?: { isCoarseFallback?: boolean },
) => {
  try {
    if (options?.isCoarseFallback) {
      const existingRaw = await AsyncStorage.getItem(LAST_KNOWN_LOCATION_KEY);
      if (existingRaw) {
        const existing = JSON.parse(existingRaw);
        if (
          existing &&
          Number.isFinite(existing.latitude) &&
          Number.isFinite(existing.longitude) &&
          (existing.isLive || (Number.isFinite(existing.accuracy) && existing.accuracy < 1000))
        ) {
          return;
        }
      }
    }
    await AsyncStorage.setItem(LAST_KNOWN_LOCATION_KEY, JSON.stringify(loc));
  } catch {}
};

/**
 * Fast coarse IP geolocation fallback for brand-new app installs
 * when GPS satellite lock has not yet resolved and AsyncStorage is empty.
 */
async function fetchCoarseIpCoordinates(): Promise<LocationCoordinates | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch('https://ipapi.co/json/', {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (
      data &&
      Number.isFinite(data.latitude) &&
      Number.isFinite(data.longitude)
    ) {
      const area = data.city
        ? `${data.city}, ${data.region || data.country_name}`
        : 'Current Region';
      const loc: LocationCoordinates = {
        latitude: data.latitude,
        longitude: data.longitude,
        accuracy: 3000,
        areaName: area,
        isLive: false,
      };
      await saveLastKnown(loc, { isCoarseFallback: true });
      return loc;
    }
  } catch {
    // Silently fall through
  } finally {
    clearTimeout(timeout);
  }
  return null;
}

const getFallbackCoordinates = async (): Promise<LocationCoordinates> => {
  try {
    const cached = await AsyncStorage.getItem(LAST_KNOWN_LOCATION_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (
        parsed &&
        Number.isFinite(parsed.latitude) &&
        Number.isFinite(parsed.longitude)
      ) {
        return { ...parsed, isLive: false };
      }
    }
  } catch {}

  // On brand-new install with empty cache, resolve local IP coordinates before defaulting to Dehradun
  const ipLoc = await fetchCoarseIpCoordinates();
  if (ipLoc) {
    return ipLoc;
  }

  return DEFAULT_COORDINATES;
};

/**
 * Robust live hardware GPS fetcher:
 * 1. Explicitly ensures Android location permission is prompted.
 * 2. Checks Android system-level last known location with high maximumAge (instantaneous).
 * 3. Tries High Accuracy GPS satellite lock.
 * 4. Falls back to Network/Wi-Fi location if indoors.
 * 5. Falls back to persistent cache or IP geolocation before default coordinates.
 */
export async function getCurrentCoordinates(options?: {
  skipGeocode?: boolean;
}): Promise<LocationCoordinates> {
  const skipGeocode = Boolean(options?.skipGeocode);
  const granted = await requestLocationPermission();
  if (!granted) {
    return getFallbackCoordinates();
  }

  let highAccuracy = true;
  try {
    const pref = await AsyncStorage.getItem('@safora_pref_high_accuracy_gps');
    if (pref === 'false') highAccuracy = false;
  } catch {}

  // Respect Android 12+ Approximate-only location grants (don't fail waiting on FINE GPS)
  if (Platform.OS === 'android' && highAccuracy) {
    try {
      const fineGranted = await PermissionsAndroid.check(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      );
      if (!fineGranted) {
        highAccuracy = false;
      }
    } catch {}
  }

  return new Promise(resolve => {
    const handleSuccess = async (lat: number, lng: number, acc: number) => {
      const resolvedName = skipGeocode
        ? `${lat.toFixed(4)}, ${lng.toFixed(4)}`
        : await reverseGeocode(lat, lng);
      const loc: LocationCoordinates = {
        latitude: lat,
        longitude: lng,
        accuracy: acc,
        areaName: resolvedName,
        isLive: true,
      };
      saveLastKnown(loc);
      resolve(loc);
    };

    // 1. Fast check: retrieve system's cached position (60s high-accuracy / 5 min coarse) so first install doesn't lag
    Geolocation.getCurrentPosition(
      cachedPos => {
        const lat = cachedPos.coords.latitude;
        const lng = cachedPos.coords.longitude;
        const accuracy = Math.round(cachedPos.coords.accuracy || 15);
        handleSuccess(lat, lng, accuracy);
      },
      () => {
        // 2. High accuracy active satellite acquisition
        Geolocation.getCurrentPosition(
          position => {
            const lat = position.coords.latitude;
            const lng = position.coords.longitude;
            const accuracy = Math.round(position.coords.accuracy || 8);
            handleSuccess(lat, lng, accuracy);
          },
          () => {
            // 3. Indoors / cellular network provider fallback
            Geolocation.getCurrentPosition(
              netPos => {
                const lat = netPos.coords.latitude;
                const lng = netPos.coords.longitude;
                const accuracy = Math.round(netPos.coords.accuracy || 20);
                handleSuccess(lat, lng, accuracy);
              },
              () => {
                // 4. Watch position warmup fallback
                let hasResolved = false;
                let watchId: number | null = null;
                const cleanup = () => {
                  if (watchId !== null) {
                    Geolocation.clearWatch(watchId);
                    watchId = null;
                  }
                };

                const timer = setTimeout(async () => {
                  if (!hasResolved) {
                    hasResolved = true;
                    cleanup();
                    const fallback = await getFallbackCoordinates();
                    resolve(fallback);
                  }
                }, 6000);

                try {
                  watchId = Geolocation.watchPosition(
                    warmPos => {
                      if (hasResolved) return;
                      hasResolved = true;
                      clearTimeout(timer);
                      cleanup();
                      const lat = warmPos.coords.latitude;
                      const lng = warmPos.coords.longitude;
                      const accuracy = Math.round(
                        warmPos.coords.accuracy || 12,
                      );
                      handleSuccess(lat, lng, accuracy);
                    },
                    async () => {
                      if (!hasResolved) {
                        hasResolved = true;
                        clearTimeout(timer);
                        cleanup();
                        const fallback = await getFallbackCoordinates();
                        resolve(fallback);
                      }
                    },
                    {
                      enableHighAccuracy: highAccuracy,
                      distanceFilter: 1,
                      interval: 1500,
                    },
                  );
                } catch {
                  clearTimeout(timer);
                  getFallbackCoordinates().then(resolve);
                }
              },
              { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 },
            );
          },
          {
            enableHighAccuracy: highAccuracy,
            timeout: 8000,
            maximumAge: 10000,
          },
        );
      },
      {
        enableHighAccuracy: false,
        timeout: 2500,
        maximumAge: highAccuracy ? 60000 : 300000,
      },
    );
  });
}

/**
 * Watch live position changes for active Safe Walk navigation
 */
export function watchUserLocation(
  onUpdate: (coords: LocationCoordinates) => void,
): () => void {
  let active = true;
  let watchId: number | null = null;

  const startWatch = (enableHighAccuracy: boolean) => {
    if (!active) return;
    watchId = Geolocation.watchPosition(
      async position => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const accuracy = Math.round(position.coords.accuracy || 8);
        const speed =
          typeof position.coords.speed === 'number' &&
          Number.isFinite(position.coords.speed) &&
          position.coords.speed >= 0
            ? position.coords.speed
            : null;
        onUpdate({
          latitude: lat,
          longitude: lng,
          accuracy,
          speed,
          areaName: 'Tracking live...',
          isLive: true,
        });
      },
      err => {
        if (__DEV__) {
          console.warn('[locationService] watchUserLocation error:', err);
        }
      },
      { enableHighAccuracy, distanceFilter: 5, interval: 3000 },
    );
  };

  AsyncStorage.getItem('@safora_pref_high_accuracy_gps')
    .then(pref => startWatch(pref !== 'false'))
    .catch(() => startWatch(true));

  return () => {
    active = false;
    if (watchId !== null) {
      Geolocation.clearWatch(watchId);
      watchId = null;
    }
  };
}
