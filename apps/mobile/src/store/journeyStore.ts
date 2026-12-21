import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { RouteCoord } from '../services/routingService';

const JOURNEY_SESSION_KEY = '@safora_active_journey_session';
const MAX_SESSION_AGE_MS = 12 * 60 * 60 * 1000; // 12 hours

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
  destination: {
    latitude: number;
    longitude: number;
    name: string;
  } | null;
  routeCoords: RouteCoord[];
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  secondsRemaining: number;
  isDeviated: boolean;
  deviationCountdown: number | null;
  guardianAlertDispatched: boolean;
  selectedGuardianIds: (string | number)[];

  // Actions
  startSession: (data: {
    journeyId: string | number;
    destination: { latitude: number; longitude: number; name: string };
    routeCoords: RouteCoord[];
    distanceMeters: number;
    durationSeconds: number;
    selectedGuardianIds: (string | number)[];
  }) => void;
  updateSecondsRemaining: (
    updater: number | ((prev: number) => number),
  ) => void;
  setDeviation: (isDeviated: boolean, countdown?: number | null) => void;
  setGuardianAlertDispatched: (dispatched: boolean) => void;
  stopSession: () => void;
  hydrateSession: () => Promise<void>;
}

export const useJourneyStore = create<JourneySessionState>((set, get) => ({
  isActive: false,
  journeyId: null,
  destination: null,
  routeCoords: [],
  routeDistanceMeters: 850,
  routeDurationSeconds: 600,
  secondsRemaining: 600,
  isDeviated: false,
  deviationCountdown: null,
  guardianAlertDispatched: false,
  selectedGuardianIds: [],

  startSession: data => {
    const nextState = {
      isActive: true,
      journeyId: data.journeyId,
      destination: data.destination,
      routeCoords: data.routeCoords,
      routeDistanceMeters: data.distanceMeters,
      routeDurationSeconds: data.durationSeconds,
      secondsRemaining: data.durationSeconds,
      isDeviated: false,
      deviationCountdown: null,
      guardianAlertDispatched: false,
      selectedGuardianIds: data.selectedGuardianIds,
    };
    set(nextState);
    persistJourneyState({ ...nextState, startedAt: Date.now() });
  },

  updateSecondsRemaining: updater => {
    const current = get().secondsRemaining;
    const next = typeof updater === 'function' ? updater(current) : updater;
    set({ secondsRemaining: Math.max(0, next) });
  },

  setDeviation: (isDeviated, countdown = null) => {
    set({ isDeviated, deviationCountdown: countdown });
    const state = get();
    if (state.isActive && state.journeyId) {
      persistJourneyState({
        isActive: state.isActive,
        journeyId: state.journeyId,
        destination: state.destination,
        routeCoords: state.routeCoords,
        routeDistanceMeters: state.routeDistanceMeters,
        routeDurationSeconds: state.routeDurationSeconds,
        secondsRemaining: state.secondsRemaining,
        isDeviated,
        deviationCountdown: countdown,
        guardianAlertDispatched: state.guardianAlertDispatched,
        selectedGuardianIds: state.selectedGuardianIds,
        startedAt:
          Date.now() -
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
        destination: state.destination,
        routeCoords: state.routeCoords,
        routeDistanceMeters: state.routeDistanceMeters,
        routeDurationSeconds: state.routeDurationSeconds,
        secondsRemaining: state.secondsRemaining,
        isDeviated: state.isDeviated,
        deviationCountdown: state.deviationCountdown,
        guardianAlertDispatched,
        selectedGuardianIds: state.selectedGuardianIds,
        startedAt:
          Date.now() -
          Math.max(0, state.routeDurationSeconds - state.secondsRemaining) *
            1000,
      });
    }
  },

  stopSession: () => {
    set({
      isActive: false,
      journeyId: null,
      destination: null,
      routeCoords: [],
      secondsRemaining: 600,
      isDeviated: false,
      deviationCountdown: null,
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
        const startedAt = Number(parsed.startedAt) || 0;
        if (startedAt > 0 && Date.now() - startedAt > MAX_SESSION_AGE_MS) {
          await AsyncStorage.removeItem(JOURNEY_SESSION_KEY).catch(() => {});
          return;
        }
        const elapsedSeconds = startedAt
          ? Math.floor((Date.now() - startedAt) / 1000)
          : 0;
        const remaining = Math.max(
          0,
          (parsed.routeDurationSeconds || 600) - elapsedSeconds,
        );

        set({
          isActive: true,
          journeyId: parsed.journeyId,
          destination: parsed.destination || null,
          routeCoords: parsed.routeCoords || [],
          routeDistanceMeters: parsed.routeDistanceMeters || 850,
          routeDurationSeconds: parsed.routeDurationSeconds || 600,
          secondsRemaining: remaining,
          isDeviated: Boolean(parsed.isDeviated),
          deviationCountdown: parsed.deviationCountdown ?? null,
          guardianAlertDispatched: Boolean(parsed.guardianAlertDispatched),
          selectedGuardianIds: parsed.selectedGuardianIds || [],
        });
      }
    } catch {
      // Ignore parse errors
    }
  },
}));
