// Zero-dependency pure-TypeScript base32 Geohash encoder (MAP-8)
// Matches apps/backend/src/utils/geohash.ts so FCM topic names align 1:1.

const BASE32_ALPHABET = '0123456789bcdefghjkmnpqrstuvwxyz';

/**
 * Encodes a latitude/longitude pair into a standard base32 geohash string.
 * Precision 5 covers approximately 4.9 km x 4.9 km (matches backend hazard_<geohash> topic).
 */
export function encodeGeohash(
  lat: number,
  lng: number,
  precision = 5,
): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return '';
  }
  const safePrecision = Math.max(1, Math.min(12, Math.floor(precision)));
  const clampedLat = Math.max(-90, Math.min(90, lat));
  const clampedLng = Math.max(-180, Math.min(180, lng));

  let latMin = -90.0;
  let latMax = 90.0;
  let lngMin = -180.0;
  let lngMax = 180.0;

  let hash = '';
  let bit = 0;
  let ch = 0;
  let evenBit = true;

  while (hash.length < safePrecision) {
    if (evenBit) {
      const mid = (lngMin + lngMax) / 2;
      if (clampedLng >= mid) {
        ch |= 1 << (4 - bit);
        lngMin = mid;
      } else {
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (clampedLat >= mid) {
        ch |= 1 << (4 - bit);
        latMin = mid;
      } else {
        latMax = mid;
      }
    }

    evenBit = !evenBit;
    if (bit < 4) {
      bit++;
    } else {
      hash += BASE32_ALPHABET[ch];
      bit = 0;
      ch = 0;
    }
  }

  return hash;
}
