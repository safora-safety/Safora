import { RouteMode } from '@safora/shared-types';

export function getJourneyLabel(mode?: RouteMode | string | null): string {
  if (mode === 'car') return 'Safe Drive';
  if (mode === 'bicycle' || mode === 'bike' || mode === 'scooter') {
    return 'Safe Ride';
  }
  return 'Safe Walk';
}

export function getJourneyModeName(mode?: RouteMode | string | null): string {
  if (mode === 'car') return 'Car';
  if (mode === 'bicycle') return 'Bicycle';
  if (mode === 'bike') return 'Bike';
  if (mode === 'scooter') return 'Scooter';
  return 'Walk';
}

export function getJourneyModeIcon(mode?: RouteMode | string | null): string {
  if (mode === 'car') return 'car';
  if (mode === 'bicycle') return 'bicycle';
  if (mode === 'bike' || mode === 'scooter') return 'motorcycle';
  return 'walking';
}

export function getJourneyModeBadge(mode?: RouteMode | string | null): string {
  if (mode === 'car') return 'CAR DRIVE';
  if (mode === 'bicycle') return 'BICYCLE RIDE';
  if (mode === 'bike') return 'BIKE RIDE';
  if (mode === 'scooter') return 'SCOOTER RIDE';
  return 'DEDICATED WALK';
}
