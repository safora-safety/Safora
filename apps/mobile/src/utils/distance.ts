/**
 * Calculate geographical distance in meters between two lat/lng coordinates
 * using the Haversine formula.
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371e3; // Earth radius in meters
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) *
      Math.cos(phi2) *
      Math.sin(deltaLambda / 2) *
      Math.sin(deltaLambda / 2);
  const c =
    2 * Math.atan2(Math.sqrt(Math.max(0, a)), Math.sqrt(Math.max(0, 1 - a)));

  return Math.round(R * c);
}

/**
 * Estimate walking duration in minutes based on average 4.5 km/h walking speed
 */
export function estimateWalkMinutes(distanceMeters: number): number {
  const speedMetersPerMin = (4.5 * 1000) / 60; // 75 m/min
  return Math.max(1, Math.round(distanceMeters / speedMetersPerMin));
}
