import { RouteCoord } from './routingService';
import { RouteMode, RouteStep } from '@safora/shared-types';

export interface NavigationPreferences {
  voiceEnabled: boolean; // Off by default for 'walk' (safety rule per MAP-5)
  earphoneOnly: boolean; // Only speak when headphones connected
  hapticEnabled: boolean; // Distinct left/right vibration cues
}

export interface NavigationState {
  currentStepIndex: number;
  currentStep: RouteStep | null;
  nextStep: RouteStep | null;
  distanceToNextTurnM: number;
  distanceFromRouteM: number;
  shouldAnnounce: boolean;
  shouldReroute: boolean;
  offRouteSinceMs: number | null;
  hapticPattern: number[] | null;
  announcedKeys: Set<string>;
}

export const DEFAULT_WALK_NAV_PREFS: NavigationPreferences = {
  voiceEnabled: false,
  earphoneOnly: true,
  hapticEnabled: true,
};

export const DEFAULT_VEHICLE_NAV_PREFS: NavigationPreferences = {
  voiceEnabled: true,
  earphoneOnly: false,
  hapticEnabled: false,
};

export function getDefaultNavPrefs(mode: RouteMode): NavigationPreferences {
  return mode === 'walk'
    ? { ...DEFAULT_WALK_NAV_PREFS }
    : { ...DEFAULT_VEHICLE_NAV_PREFS };
}

export function getAnnouncementThresholds(mode: RouteMode): number[] {
  return mode === 'walk' ? [30, 8] : [200, 50, 12];
}

export function getRerouteConfig(mode: RouteMode): {
  offRouteMeters: number;
  sustainedMs: number;
} {
  return mode === 'walk'
    ? { offRouteMeters: 40, sustainedMs: 10000 }
    : { offRouteMeters: 60, sustainedMs: 10000 };
}

export function getHapticPatternForManeuver(
  maneuver: string,
): number[] | null {
  const m = (maneuver || '').toLowerCase();
  if (m.includes('left')) return [0, 120, 80, 120]; // two short pulses = left
  if (m.includes('right')) return [0, 350]; // one long pulse = right
  if (m.includes('arrive')) return [0, 100, 60, 100, 60, 200];
  return null;
}

export function shouldSpeakInstruction(
  prefs: NavigationPreferences,
  headphonesConnected: boolean,
): boolean {
  if (!prefs.voiceEnabled) return false;
  if (prefs.earphoneOnly && !headphonesConnected) return false;
  return true;
}

function haversineMeters(a: RouteCoord, b: RouteCoord): number {
  const R = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLng = ((b.longitude - a.longitude) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((a.latitude * Math.PI) / 180) *
      Math.cos((b.latitude * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return (
    R * 2 * Math.atan2(Math.sqrt(Math.max(0, x)), Math.sqrt(Math.max(0, 1 - x)))
  );
}

function distanceToSegmentMeters(
  p: RouteCoord,
  a: RouteCoord,
  b: RouteCoord,
): number {
  const avgLat = ((a.latitude + b.latitude + p.latitude) / 3) * (Math.PI / 180);
  const kx = Math.cos(avgLat) * 111320;
  const ky = 110540;
  const px = p.longitude * kx;
  const py = p.latitude * ky;
  const ax = a.longitude * kx;
  const ay = a.latitude * ky;
  const bx = b.longitude * kx;
  const by = b.latitude * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const segLenSq = dx * dx + dy * dy;
  if (segLenSq === 0) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / segLenSq),
  );
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Snap current GPS position to the closest route SEGMENT (not just vertices),
 * preventing false off-route reroutes along straight road segments.
 */
export function snapToRoute(
  position: RouteCoord,
  polyline: RouteCoord[],
): { index: number; distanceMeters: number } {
  if (polyline.length === 0) {
    return { index: 0, distanceMeters: 0 };
  }
  if (polyline.length === 1) {
    return {
      index: 0,
      distanceMeters: Math.round(haversineMeters(position, polyline[0])),
    };
  }
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const d = distanceToSegmentMeters(position, polyline[i], polyline[i + 1]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return { index: bestIdx, distanceMeters: Math.round(bestDist) };
}

/**
 * Advance turn-by-turn navigation state from a new GPS sample (pure / immutable).
 */
export function evaluateNavigationTick(params: {
  position: RouteCoord;
  polyline: RouteCoord[];
  steps: RouteStep[];
  mode: RouteMode;
  nowMs: number;
  prevOffRouteSinceMs: number | null;
  announcedKeys: Set<string>;
  prefs: NavigationPreferences;
  headphonesConnected: boolean;
}): NavigationState {
  const {
    position,
    polyline,
    steps,
    mode,
    nowMs,
    prevOffRouteSinceMs,
    announcedKeys,
    prefs,
    headphonesConnected,
  } = params;

  const nextAnnouncedKeys = new Set(announcedKeys);
  const snap = snapToRoute(position, polyline);
  const rerouteCfg = getRerouteConfig(mode);

  let offRouteSinceMs: number | null = null;
  let shouldReroute = false;
  if (snap.distanceMeters > rerouteCfg.offRouteMeters) {
    offRouteSinceMs = prevOffRouteSinceMs ?? nowMs;
    if (nowMs - offRouteSinceMs >= rerouteCfg.sustainedMs) {
      shouldReroute = true;
    }
  }

  let currentStepIndex = 0;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].pointIndex <= snap.index) {
      currentStepIndex = i;
    }
  }
  const currentStep = steps[currentStepIndex] ?? null;
  const nextStep = steps[currentStepIndex + 1] ?? null;
  const targetStep = nextStep ?? (currentStep?.maneuver === 'arrive' ? currentStep : null);

  let distanceToNextTurnM = currentStep?.distanceM ?? 0;
  if (targetStep && polyline[targetStep.pointIndex]) {
    distanceToNextTurnM = Math.round(
      haversineMeters(position, polyline[targetStep.pointIndex]),
    );
  }

  const thresholds = getAnnouncementThresholds(mode);
  let shouldAnnounce = false;
  let hapticPattern: number[] | null = null;

  if (targetStep) {
    const stepKeyIdx = nextStep ? currentStepIndex + 1 : currentStepIndex;
    for (const t of thresholds) {
      if (distanceToNextTurnM <= t) {
        const key = `${stepKeyIdx}@${t}`;
        if (!nextAnnouncedKeys.has(key)) {
          nextAnnouncedKeys.add(key);
          shouldAnnounce = shouldSpeakInstruction(prefs, headphonesConnected);
          if (prefs.hapticEnabled) {
            hapticPattern = getHapticPatternForManeuver(targetStep.maneuver);
          }
        }
        break;
      }
    }
  }

  return {
    currentStepIndex,
    currentStep,
    nextStep,
    distanceToNextTurnM,
    distanceFromRouteM: snap.distanceMeters,
    shouldAnnounce,
    shouldReroute,
    offRouteSinceMs,
    hapticPattern,
    announcedKeys: nextAnnouncedKeys,
  };
}
