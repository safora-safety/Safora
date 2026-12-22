import { create } from 'zustand';
import { Alert, NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { User } from '@safora/shared-types';
import { AuthService } from '../services/authService';
import { GoogleSignInService } from '../services/googleSignInService';
import { notificationService } from '../services/notificationService';
import { connectSocket, disconnectSocket } from '../services/socketService';
import { setUnauthorizedHandler } from '../services/apiClient';
import { useJourneyStore } from './journeyStore';
import { SirenService } from '../services/sirenService';
import { AudioRecorderService } from '../services/audioRecorderService';
import { guardianSosService } from '../services/guardianSosService';
import { apiClient } from '../services/apiClient';
import { clearDuressPin } from '../services/duressPinService';

export type UserProfile = User;

export interface SavedProfile {
  id: string | number;
  name: string;
  email: string;
  phone?: string;
  token?: string;
  lastActive?: string;
}

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isGuest: boolean;
  sessionExpired: boolean;
  hasSeenOnboarding: boolean;
  isHydrated: boolean;
  isLoading: boolean;
  error: string | null;
  savedProfiles: SavedProfile[];

  // Actions
  hydrateAuth: () => Promise<void>;
  setToken: (token: string) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  enterAsGuest: () => Promise<void>;
  login: (email: string, pass: string) => Promise<boolean>;
  loginWithGoogle: () => Promise<boolean>;
  register: (
    name: string,
    email: string,
    phone: string,
    pass: string,
  ) => Promise<boolean>;
  logout: () => Promise<void>;
  updateProfile: (data: Partial<User>) => Promise<boolean>;
  removeSavedProfile: (id: string | number) => Promise<void>;
  clearError: () => void;
}

const STORAGE_KEYS = {
  USER: '@safora_user',
  TOKEN: '@safora_token',
  IS_GUEST: '@safora_is_guest',
  ONBOARDING_SEEN: '@safora_onboarding_seen',
  SAVED_PROFILES: '@safora_saved_profiles',
};

function normalizeUser(u: User): User {
  const termsAt =
    u.termsAcceptedAt ||
    u.terms_accepted_at ||
    (u as any).terms_accepted_at ||
    null;
  const ageAck =
    u.ageNoticeAck !== undefined
      ? Boolean(u.ageNoticeAck)
      : u.age_notice_ack !== undefined
        ? Boolean(u.age_notice_ack)
        : undefined;

  return {
    ...u,
    termsAcceptedAt: termsAt,
    terms_accepted_at: termsAt,
    ageNoticeAck: ageAck,
    age_notice_ack: ageAck,
  };
}

const SESSION_DATA_KEYS = [
  '@safora_active_journey_session',
  '@safora_offline_pending_reports',
  '@safora_cached_nearby_hazards',
  '@safora_last_known_location',
  '@safora_custom_emergency_contacts',
];

async function clearUserSessionData(options?: {
  unregisterFcm?: boolean;
  preservePendingReports?: boolean;
  preserveDuressPin?: boolean;
}): Promise<void> {
  if (options?.unregisterFcm) {
    try {
      const token = await AsyncStorage.getItem(STORAGE_KEYS.TOKEN);
      const isGuest =
        (await AsyncStorage.getItem(STORAGE_KEYS.IS_GUEST)) === 'true';
      if (!isGuest && token && token !== 'guest-session-token') {
        await apiClient
          .post(
            '/users/fcm-token',
            { token: null },
            {
              timeout: 3000,
              headers: { 'X-Skip-Auth-Logout': 'true' },
            },
          )
          .catch(() => {});
      }
    } catch {
      // Best-effort only
    }
  }

  try {
    notificationService.cleanup();
  } catch {}
  disconnectSocket();
  try {
    SirenService.stopSiren().catch(() => {});
  } catch {}
  try {
    AudioRecorderService.stopSilent().catch(() => {});
  } catch {}
  if (Platform.OS === 'android') {
    try {
      NativeModules.SafeWalkService?.stop?.()?.catch?.(() => {});
    } catch {}
  }
  try {
    guardianSosService.dismissEmergency();
  } catch {}
  try {
    useJourneyStore.getState().stopSession();
  } catch {}
  if (!options?.preserveDuressPin) {
    try {
      await clearDuressPin();
    } catch {}
  }
  try {
    const keysToRemove = options?.preservePendingReports
      ? SESSION_DATA_KEYS.filter(
          key => key !== '@safora_offline_pending_reports',
        )
      : SESSION_DATA_KEYS;
    await Promise.all(keysToRemove.map(key => AsyncStorage.removeItem(key)));
  } catch {
    // Cleanup fallback
  }
}

export const useAuthStore = create<AuthState>((set, _get) => ({
  user: null,
  token: null,
  isAuthenticated: false,
  isGuest: false,
  sessionExpired: false,
  hasSeenOnboarding: false,
  isHydrated: false,
  isLoading: false,
  error: null,
  savedProfiles: [],

  setToken: async (newToken: string) => {
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.TOKEN, newToken);
    } catch {
      // Storage fallback
    }
    set({ token: newToken, sessionExpired: false });
    if (!_get().isGuest && newToken && newToken !== 'guest-session-token') {
      if (Platform.OS === 'android') {
        try {
          NativeModules.SafeWalkService?.updateAuthToken?.(newToken)?.catch?.(
            () => {},
          );
        } catch {}
      }
      connectSocket(newToken);
    }
  },

  hydrateAuth: async () => {
    try {
      const [
        storedUser,
        storedToken,
        storedGuest,
        storedOnboarding,
        storedProfiles,
      ] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEYS.USER),
        AsyncStorage.getItem(STORAGE_KEYS.TOKEN),
        AsyncStorage.getItem(STORAGE_KEYS.IS_GUEST),
        AsyncStorage.getItem(STORAGE_KEYS.ONBOARDING_SEEN),
        AsyncStorage.getItem(STORAGE_KEYS.SAVED_PROFILES),
      ]);

      let parsedProfiles: SavedProfile[] = [];
      try {
        const rawProfiles = storedProfiles ? JSON.parse(storedProfiles) : [];
        parsedProfiles = Array.isArray(rawProfiles) ? rawProfiles : [];
      } catch {
        parsedProfiles = [];
      }

      const isGuest = storedGuest === 'true';
      const hasSeenOnboarding = storedOnboarding === 'true';

      if (storedUser && (storedToken || isGuest)) {
        let parsedUser: User;
        try {
          parsedUser = JSON.parse(storedUser) as User;
        } catch {
          await clearUserSessionData();
          await Promise.all([
            AsyncStorage.removeItem(STORAGE_KEYS.USER),
            AsyncStorage.removeItem(STORAGE_KEYS.TOKEN),
            AsyncStorage.removeItem(STORAGE_KEYS.IS_GUEST),
          ]).catch(() => {});
          set({
            user: null,
            token: null,
            isAuthenticated: false,
            isGuest: false,
            hasSeenOnboarding,
            isHydrated: true,
            savedProfiles: parsedProfiles,
          });
          return;
        }

        parsedUser = normalizeUser(parsedUser);

        set({
          user: parsedUser,
          token: isGuest ? storedToken || 'guest-session-token' : storedToken,
          isAuthenticated: true,
          isGuest,
          sessionExpired: false,
          hasSeenOnboarding: true,
          isHydrated: true,
          savedProfiles: parsedProfiles,
        });

        if (!isGuest && storedToken && storedToken !== 'guest-session-token') {
          connectSocket(storedToken);
        }
      } else {
        set({
          user: null,
          token: null,
          isAuthenticated: false,
          isGuest: false,
          isHydrated: true,
          hasSeenOnboarding,
          savedProfiles: parsedProfiles,
        });
      }
    } catch {
      set({ isHydrated: true });
    }
  },

  completeOnboarding: async () => {
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.ONBOARDING_SEEN, 'true');
      set({ hasSeenOnboarding: true });
    } catch {
      set({ hasSeenOnboarding: true });
    }
  },

  enterAsGuest: async () => {
    await clearUserSessionData({ unregisterFcm: true });
    const guestUser: User = {
      id: 'guest-user',
      name: 'Guest Explorer',
      email: 'guest@safora.app',
      role: 'user',
    };

    try {
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(guestUser));
      await AsyncStorage.setItem(STORAGE_KEYS.TOKEN, 'guest-session-token');
      await AsyncStorage.setItem(STORAGE_KEYS.IS_GUEST, 'true');
      await AsyncStorage.setItem(STORAGE_KEYS.ONBOARDING_SEEN, 'true');
    } catch {
      // Storage fallback
    }

    set({
      user: guestUser,
      token: 'guest-session-token',
      isAuthenticated: true,
      isGuest: true,
      hasSeenOnboarding: true,
      error: null,
    });
  },

  login: async (email: string, pass: string) => {
    set({ isLoading: true, error: null });
    try {
      const rawUser = await AuthService.login(email, pass);
      const user = normalizeUser(rawUser.user);
      const token = rawUser.token;

      const prevUserId = _get().user?.id;
      if (prevUserId && String(prevUserId) !== String(user.id)) {
        await clearUserSessionData({ unregisterFcm: true });
      }

      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
      await AsyncStorage.setItem(STORAGE_KEYS.TOKEN, token);
      await AsyncStorage.setItem(STORAGE_KEYS.IS_GUEST, 'false');
      await AsyncStorage.setItem(STORAGE_KEYS.ONBOARDING_SEEN, 'true');

      // Update saved profiles
      const newProfile: SavedProfile = {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        lastActive: new Date().toISOString(),
      };
      const filtered = _get().savedProfiles.filter(
        p => String(p.id) !== String(user.id) && p.email !== user.email,
      );
      const updatedProfiles = [newProfile, ...filtered];
      await AsyncStorage.setItem(
        STORAGE_KEYS.SAVED_PROFILES,
        JSON.stringify(updatedProfiles),
      );

      set({
        user,
        token,
        isAuthenticated: true,
        isGuest: false,
        sessionExpired: false,
        hasSeenOnboarding: true,
        isLoading: false,
        savedProfiles: updatedProfiles,
      });

      connectSocket(token);
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      set({ error: msg, isLoading: false });
      return false;
    }
  },

  loginWithGoogle: async () => {
    set({ isLoading: true, error: null });
    try {
      const idToken = await GoogleSignInService.promptGoogleSignIn();
      const rawUser = await AuthService.loginWithGoogle(idToken);
      const user = normalizeUser(rawUser.user);
      const token = rawUser.token;

      const prevUserId = _get().user?.id;
      if (prevUserId && String(prevUserId) !== String(user.id)) {
        await clearUserSessionData({ unregisterFcm: true });
      }

      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
      await AsyncStorage.setItem(STORAGE_KEYS.TOKEN, token);
      await AsyncStorage.setItem(STORAGE_KEYS.IS_GUEST, 'false');
      await AsyncStorage.setItem(STORAGE_KEYS.ONBOARDING_SEEN, 'true');

      // Update saved profiles
      const newProfile: SavedProfile = {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        lastActive: new Date().toISOString(),
      };
      const filtered = _get().savedProfiles.filter(
        p => String(p.id) !== String(user.id) && p.email !== user.email,
      );
      const updatedProfiles = [newProfile, ...filtered];
      await AsyncStorage.setItem(
        STORAGE_KEYS.SAVED_PROFILES,
        JSON.stringify(updatedProfiles),
      );

      set({
        user,
        token,
        isAuthenticated: true,
        isGuest: false,
        sessionExpired: false,
        hasSeenOnboarding: true,
        isLoading: false,
        savedProfiles: updatedProfiles,
      });

      connectSocket(token);
      return true;
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Google authentication failed';
      set({ error: msg, isLoading: false });
      return false;
    }
  },

  register: async (
    name: string,
    email: string,
    phone: string,
    pass: string,
  ) => {
    set({ isLoading: true, error: null });
    try {
      const rawUser = await AuthService.register(name, email, phone, pass);
      const user = normalizeUser(rawUser.user);
      const token = rawUser.token;

      const prevUserId = _get().user?.id;
      if (prevUserId && String(prevUserId) !== String(user.id)) {
        await clearUserSessionData({ unregisterFcm: true });
      }

      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
      await AsyncStorage.setItem(STORAGE_KEYS.TOKEN, token);
      await AsyncStorage.setItem(STORAGE_KEYS.IS_GUEST, 'false');
      await AsyncStorage.setItem(STORAGE_KEYS.ONBOARDING_SEEN, 'true');

      // Update saved profiles
      const newProfile: SavedProfile = {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        lastActive: new Date().toISOString(),
      };
      const filtered = _get().savedProfiles.filter(
        p => String(p.id) !== String(user.id) && p.email !== user.email,
      );
      const updatedProfiles = [newProfile, ...filtered];
      await AsyncStorage.setItem(
        STORAGE_KEYS.SAVED_PROFILES,
        JSON.stringify(updatedProfiles),
      );

      set({
        user,
        token,
        isAuthenticated: true,
        isGuest: false,
        sessionExpired: false,
        hasSeenOnboarding: true,
        isLoading: false,
        savedProfiles: updatedProfiles,
      });

      connectSocket(token);
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Registration failed';
      set({ error: msg, isLoading: false });
      return false;
    }
  },

  logout: async () => {
    await clearUserSessionData({ unregisterFcm: true });
    GoogleSignInService.signOut().catch(() => {});
    const currentUser = _get().user;
    let profiles = _get().savedProfiles;

    // Ensure valid non-guest user is preserved in saved profiles list
    if (currentUser && !_get().isGuest && currentUser.id !== 'guest-user') {
      const profileRecord: SavedProfile = {
        id: currentUser.id,
        name: currentUser.name,
        email: currentUser.email,
        phone: currentUser.phone,
        lastActive: new Date().toISOString(),
      };
      const filtered = profiles.filter(
        p =>
          String(p.id) !== String(currentUser.id) &&
          p.email !== currentUser.email,
      );
      profiles = [profileRecord, ...filtered];
      try {
        await AsyncStorage.setItem(
          STORAGE_KEYS.SAVED_PROFILES,
          JSON.stringify(profiles),
        );
      } catch {
        // Fallback
      }
    }

    try {
      await Promise.all([
        AsyncStorage.removeItem(STORAGE_KEYS.USER),
        AsyncStorage.removeItem(STORAGE_KEYS.TOKEN),
        AsyncStorage.removeItem(STORAGE_KEYS.IS_GUEST),
      ]);
    } catch {
      // Cleanup fallback
    }

    set({
      user: null,
      token: null,
      isAuthenticated: false,
      isGuest: false,
      sessionExpired: false,
      error: null,
      savedProfiles: profiles,
    });
  },

  removeSavedProfile: async (id: string | number) => {
    const updated = _get().savedProfiles.filter(
      p => String(p.id) !== String(id),
    );
    try {
      await AsyncStorage.setItem(
        STORAGE_KEYS.SAVED_PROFILES,
        JSON.stringify(updated),
      );
    } catch {
      // Fallback
    }
    set({ savedProfiles: updated });
  },

  updateProfile: async (data: Partial<User>) => {
    set({ isLoading: true, error: null });
    try {
      const currentUser = _get().user;
      if (!currentUser) throw new Error('No user logged in');

      let updatedUser: User;
      if (_get().isGuest) {
        updatedUser = {
          ...currentUser,
          ...data,
        };
      } else {
        const res = await AuthService.updateProfile({
          name: data.name,
          email: data.email,
          phone: data.phone,
          bloodGroup: data.bloodGroup,
          emergencyNotes: data.emergencyNotes,
          age: (data as any).age,
          ageNoticeAck: (data as any).ageNoticeAck,
          termsAcceptedAt: (data as any).termsAcceptedAt,
        });
        updatedUser = normalizeUser({
          ...currentUser,
          ...res.user,
          ...data,
          termsAcceptedAt:
            (data as any).termsAcceptedAt ||
            (data as any).terms_accepted_at ||
            (res.user as any)?.termsAcceptedAt ||
            (res.user as any)?.terms_accepted_at,
          terms_accepted_at:
            (data as any).terms_accepted_at ||
            (data as any).termsAcceptedAt ||
            (res.user as any)?.terms_accepted_at ||
            (res.user as any)?.termsAcceptedAt,
          ageNoticeAck:
            (data as any).ageNoticeAck ??
            (data as any).age_notice_ack ??
            (res.user as any)?.ageNoticeAck ??
            (res.user as any)?.age_notice_ack,
          age_notice_ack:
            (data as any).age_notice_ack ??
            (data as any).ageNoticeAck ??
            (res.user as any)?.age_notice_ack ??
            (res.user as any)?.ageNoticeAck,
        });
      }

      await AsyncStorage.setItem(
        STORAGE_KEYS.USER,
        JSON.stringify(updatedUser),
      );
      set({ user: updatedUser, isLoading: false });
      return true;
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Failed to update profile';
      set({ error: msg, isLoading: false });
      return false;
    }
  },

  clearError: () => set({ error: null }),
}));

let lastSessionExpiredAlert = 0;

setUnauthorizedHandler(() => {
  const state = useAuthStore.getState();
  if (state.isGuest) {
    return;
  }

  const hasActiveEmergencyOrWalk =
    AudioRecorderService.isCurrentlyRecording() ||
    useJourneyStore.getState().isActive;
  const wasLoggedIn = state.isAuthenticated && !state.isGuest;
  const now = Date.now();

  if (hasActiveEmergencyOrWalk) {
    // Never interrupt an active SOS recording or Safe Walk on 401.
    // Clear only the revoked token and keep user/UI/offline queue/contacts alive.
    AsyncStorage.removeItem(STORAGE_KEYS.TOKEN).catch(() => {});
    useAuthStore.setState({
      token: null,
      sessionExpired: true,
    });

    if (wasLoggedIn && now - lastSessionExpiredAlert > 15000) {
      lastSessionExpiredAlert = now;
      Alert.alert(
        'Session Expired',
        'Your security session expired while an active safety session is running. Your active Safe Walk / SOS recording continues uninterrupted — please sign in again once you are safe.',
        [{ text: 'OK' }],
      );
    }
    return;
  }

  clearUserSessionData({
    preservePendingReports: true,
    preserveDuressPin: true,
  }).catch(() => {});
  Promise.all([
    AsyncStorage.removeItem(STORAGE_KEYS.USER),
    AsyncStorage.removeItem(STORAGE_KEYS.TOKEN),
    AsyncStorage.removeItem(STORAGE_KEYS.IS_GUEST),
  ]).catch(() => {});

  useAuthStore.setState({
    user: null,
    token: null,
    isAuthenticated: false,
    isGuest: false,
    sessionExpired: false,
  });

  if (wasLoggedIn && now - lastSessionExpiredAlert > 15000) {
    lastSessionExpiredAlert = now;
    Alert.alert(
      'Session Expired',
      'Your security session has expired. Please log in again to continue.',
      [{ text: 'OK' }],
    );
  }
});
