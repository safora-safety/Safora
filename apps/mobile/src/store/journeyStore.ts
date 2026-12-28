import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { RouteMode } from '@safora/shared-types';
import { RouteCoord } from '../services/routingService';

const JOURNEY_SESSION_KEY = '@safora_active_journey_session';
const MAX_SESSION_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours
const DEVIATION_STALE_GRACE_MS = 60 * 1000; // 60s beyond deadline before clearing stale flag

function persistJourneyState(
  state: Partial<JourneySessionState> & { startedAt?: number },
) {
  AsyncStorage.setItem(
    JOURNEY_SESSION_KEY,
    JSON.stringify({
      ...state,
      startedAt: state.startedAt ?? Date.now(),
    }),
  ).catch(() => {});
}

export interface JourneySessionState {
  isActive: boolean;
  journeyId: string | number | null;
  mode: RouteMode;
  destination: {
    latitude: number;
    longitude: number;
    name: string;
  } | null;
  routeCoords: RouteCoord[];
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  endsAtMs: number | null;
  secondsRemaining: number;
  isDeviated: boolean;
  deviationCountdown: number | null;
  deviationDeadlineMs: number | null;
  guardianAlertDispatched: boolean;
  selectedGuardianIds: (string | number)[];

  // Actions
  startSession: (data: {
    journeyId: string | number;
    mode?: RouteMode;
    destination: { latitude: number; longitude: number; name: string };
    routeCoords: RouteCoord[];
    distanceMeters: number;
    durationSeconds: number;
    selectedGuardianIds: (string | number)[];
  }) => void;
  updateSecondsRemaining: (
    updater: number | ((prev: number) => number),
  ) => void;
  setDeviation: (
    isDeviated: boolean,
    countdown?: number | null,
    deadlineMs?: number | null,
  ) => void;
  setGuardianAlertDispatched: (dispatched: boolean) => void;
  stopSession: () => void;
  hydrateSession: () => Promise<void>;
}

export const useJourneyStore = create<JourneySessionState>((set, get) => ({
  isActive: false,
  journeyId: null,
  mode: 'walk',
  destination: null,
  routeCoords: [],
  routeDistanceMeters: 850,
  routeDurationSeconds: 600,
  endsAtMs: null,
  secondsRemaining: 600,
  isDeviated: false,
  deviationCountdown: null,
  deviationDeadlineMs: null,
  guardianAlertDispatched: false,
  selectedGuardianIds: [],

  startSession: data => {
    const now = Date.now();
    const endsAtMs = now + Math.max(0, data.durationSeconds) * 1000;
    const nextState = {
      isActive: true,
      journeyId: data.journeyId,
      mode: data.mode || 'walk',
      destination: data.destination,
      routeCoords: data.routeCoords,
      routeDistanceMeters: data.distanceMeters,
      routeDurationSeconds: data.durationSeconds,
      endsAtMs,
      secondsRemaining: data.durationSeconds,
      isDeviated: false,
      deviationCountdown: null,
      deviationDeadlineMs: null,
      guardianAlertDispatched: false,
      selectedGuardianIds: Array.isArray(data.selectedGuardianIds)
        ? data.selectedGuardianIds
        : [],
    };
    set(nextState);
    persistJourneyState({ ...nextState, startedAt: now });
  },

  updateSecondsRemaining: updater => {
    const current = get().secondsRemaining;
    const next = Math.max(
      0,
      typeof updater === 'function' ? updater(current) : updater,
    );
    set({ secondsRemaining: next });
  },

  setDeviation: (isDeviated, countdown = null, deadlineMs = undefined) => {
    const nextDeadline = !isDeviated
      ? null
      : deadlineMs !== undefined
        ? deadlineMs
        : countdown != null
          ? Date.now() + Math.max(0, countdown) * 1000
          : null;
    set({
      isDeviated,
      deviationCountdown: isDeviated ? countdown : null,
      deviationDeadlineMs: nextDeadline,
    });
    const state = get();
    if (state.isActive && state.journeyId) {
      persistJourneyState({
        isActive: state.isActive,
        journeyId: state.journeyId,
        mode: state.mode,
        destination: state.destination,
        routeCoords: state.routeCoords,
        routeDistanceMeters: state.routeDistanceMeters,
        routeDurationSeconds: state.routeDurationSeconds,
        endsAtMs: state.endsAtMs,
        secondsRemaining: state.secondsRemaining,
        isDeviated,
        deviationCountdown: isDeviated ? countdown : null,
        deviationDeadlineMs: nextDeadline,
        guardianAlertDispatched: state.guardianAlertDispatched,
        selectedGuardianIds: state.selectedGuardianIds,
        startedAt:
          state.endsAtMs != null
            ? state.endsAtMs - state.routeDurationSeconds * 1000
            : Date.now() -
              Math.max(0, state.routeDurationSeconds - state.secondsRemaining) *
                1000,
      });
    }
  },

  setGuardianAlertDispatched: guardianAlertDispatched => {
    set({ guardianAlertDispatched });
    const state = get();
    if (state.isActive && state.journeyId) {
      persistJourneyState({
        isActive: state.isActive,
        journeyId: state.journeyId,
        mode: state.mode,
        destination: state.destination,
        routeCoords: state.routeCoords,
        routeDistanceMeters: state.routeDistanceMeters,
        routeDurationSeconds: state.routeDurationSeconds,
        endsAtMs: state.endsAtMs,
        secondsRemaining: state.secondsRemaining,
        isDeviated: state.isDeviated,
        deviationCountdown: state.deviationCountdown,
        deviationDeadlineMs: state.deviationDeadlineMs,
        guardianAlertDispatched,
        selectedGuardianIds: state.selectedGuardianIds,
        startedAt:
          state.endsAtMs != null
            ? state.endsAtMs - state.routeDurationSeconds * 1000
            : Date.now() -
              Math.max(0, state.routeDurationSeconds - state.secondsRemaining) *
                1000,
      });
    }
  },

  stopSession: () => {
    set({
      isActive: false,
      journeyId: null,
      mode: 'walk',
      destination: null,
      routeCoords: [],
      endsAtMs: null,
      secondsRemaining: 600,
      isDeviated: false,
      deviationCountdown: null,
      deviationDeadlineMs: null,
      guardianAlertDispatched: false,
      selectedGuardianIds: [],
    });
    AsyncStorage.removeItem(JOURNEY_SESSION_KEY).catch(() => {});
  },

  hydrateSession: async () => {
    try {
      const raw = await AsyncStorage.getItem(JOURNEY_SESSION_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.isActive && parsed.journeyId) {
        const now = Date.now();
        const startedAt = Number(parsed.startedAt) || 0;
        if (startedAt > 0 && now - startedAt > MAX_SESSION_AGE_MS) {
          await AsyncStorage.removeItem(JOURNEY_SESSION_KEY).catch(() => {});
          return;
        }
        const durationSecs = Number(parsed.routeDurationSeconds) || 600;
        const endsAtMs =
          typeof parsed.endsAtMs === 'number' && Number.isFinite(parsed.endsAtMs)
            ? parsed.endsAtMs
            : startedAt > 0
              ? startedAt + durationSecs * 1000
              : now + durationSecs * 1000;
        const remaining = Math.max(0, Math.ceil((endsAtMs - now) / 1000));

        let isDeviated = Boolean(parsed.isDeviated);
        let deviationDeadlineMs: number | null =
          typeof parsed.deviationDeadlineMs === 'number' &&
          Number.isFinite(parsed.deviationDeadlineMs)
            ? parsed.deviationDeadlineMs
            : null;
        let deviationCountdown: number | null =
          typeof parsed.deviationCountdown === 'number' &&
          Number.isFinite(parsed.deviationCountdown)
            ? parsed.deviationCountdown
            : null;

        if (isDeviated) {
          if (deviationDeadlineMs != null) {
            if (now > deviationDeadlineMs + DEVIATION_STALE_GRACE_MS) {
              // Expired well beyond grace window: clear stale deviation modal
              isDeviated = false;
              deviationDeadlineMs = null;
              deviationCountdown = null;
            } else {
              deviationCountdown = Math.max(
                0,
                Math.ceil((deviationDeadlineMs - now) / 1000),
              );
            }
          } else {
            // Legacy persisted deviation without deadline: clear stale flag
            isDeviated = false;
            deviationCountdown = null;
          }
        }

        set({
          isActive: true,
          journeyId: parsed.journeyId,
          mode:
            parsed.mode === 'bicycle' ||
            parsed.mode === 'bike' ||
            parsed.mode === 'scooter' ||
            parsed.mode === 'car'
              ? parsed.mode
              : 'walk',
          destination: parsed.destination || null,
          routeCoords: parsed.routeCoords || [],
          routeDistanceMeters: parsed.routeDistanceMeters || 850,
          routeDurationSeconds: durationSecs,
          endsAtMs,
          secondsRemaining: remaining,
          isDeviated,
          deviationCountdown,
          deviationDeadlineMs,
          guardianAlertDispatched: Boolean(parsed.guardianAlertDispatched),
          selectedGuardianIds: parsed.selectedGuardianIds || [],
        });
      }
    } catch {
      // Ignore parse errors
    }
  },
}));
