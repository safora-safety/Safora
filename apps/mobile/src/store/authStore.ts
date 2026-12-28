import { create } from 'zustand';
import { Alert, AppState, NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { User } from '@safora/shared-types';
import { AuthService } from '../services/authService';
import { GoogleSignInService } from '../services/googleSignInService';
import { notificationService } from '../services/notificationService';
import { connectSocket, disconnectSocket } from '../services/socketService';
import {
  apiClient,
  bumpAuthSessionGeneration,
  refreshAccessTokenSingleFlight,
  setTokenRefreshedHandler,
  setUnauthorizedHandler,
} from '../services/apiClient';
import {
  clearAuthTokens,
  getAccessToken,
  getJwtExpiryMs,
  getRefreshToken,
  reconcileTokensWithNative,
  setAuthTokens,
} from '../services/tokenService';
import { useJourneyStore } from './journeyStore';
import { SirenService } from '../services/sirenService';
import { AudioRecorderService } from '../services/audioRecorderService';
import { guardianSosService } from '../services/guardianSosService';
import { clearDuressPin } from '../services/duressPinService';
import { clearDuressCodeword } from '../services/duressCodewordService';
import {
  clearSafetyCodesDirty,
  clearSafetyCodesOwnerAndData,
  getSafetyCodesOwnerId,
  SAFETY_CODES_DIRTY_KEY,
  SAFETY_CODES_OWNER_KEY,
} from '../services/safetyCodesSyncService';
import { ChatService } from '../services/chatService';
import {
  clearNativeSosConfig,
  stopGuardMode,
  syncContactsToNativeStore,
  syncNativeSosConfig,
} from '../services/nativeTriggersService';

export type UserProfile = User & {
  deletionStatus?: 'pending_review' | 'none' | string | null;
  deletion_status?: string | null;
  deletionScheduledFor?: string | null;
  deletion_scheduled_for?: string | null;
  deletionRequestedAt?: string | null;
  deletion_requested_at?: string | null;
  avatar_url?: string | null;
};

export interface SavedProfile {
  id: string | number;
  name: string;
  email: string;
  phone?: string;
  token?: string;
  lastActive?: string;
}

interface AuthState {
  user: UserProfile | null;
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
  setToken: (token: string, refreshToken?: string) => Promise<void>;
  setUser: (user: UserProfile) => Promise<void>;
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
  logout: (options?: { removeCurrentProfile?: boolean }) => Promise<void>;
  updateProfile: (data: Partial<UserProfile>) => Promise<boolean>;
  removeSavedProfile: (id: string | number) => Promise<void>;
  clearError: () => void;
}

const STORAGE_KEYS = {
  USER: '@safora_user',
  IS_GUEST: '@safora_is_guest',
  ONBOARDING_SEEN: '@safora_onboarding_seen',
  SAVED_PROFILES: '@safora_saved_profiles',
};

let proactiveRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let appStateSubscription: { remove: () => void } | null = null;

function ensureAppStateRefreshListener(): void {
  if (appStateSubscription) return;
  appStateSubscription = AppState.addEventListener('change', nextState => {
    if (nextState !== 'active') return;
    const state = useAuthStore.getState();
    if (!state.isAuthenticated || state.isGuest || !state.token) return;
    const expMs = getJwtExpiryMs(state.token);
    if (expMs && expMs - Date.now() < 2 * 60 * 1000) {
      refreshAccessTokenSingleFlight().catch(() => {});
    }
  });
}

function clearProactiveRefreshTimer(): void {
  if (proactiveRefreshTimer) {
    clearTimeout(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
  }
}

function scheduleProactiveRefresh(accessToken: string | null): void {
  clearProactiveRefreshTimer();
  if (!accessToken || accessToken === 'guest-session-token') return;
  ensureAppStateRefreshListener();
  const expMs = getJwtExpiryMs(accessToken);
  if (!expMs) return;
  // Refresh ~2 minutes before expiry (min 30s delay to avoid spin loops)
  const delayMs = Math.max(30_000, expMs - Date.now() - 2 * 60 * 1000);
  proactiveRefreshTimer = setTimeout(() => {
    const state = useAuthStore.getState();
    if (!state.isAuthenticated || state.isGuest) return;
    refreshAccessTokenSingleFlight()
      .then(res => {
        if (res.status === 'transient' && useAuthStore.getState().isAuthenticated) {
          scheduleProactiveRefresh(useAuthStore.getState().token);
        }
      })
      .catch(() => {});
  }, delayMs);
}

function pushTokenToNativeService(
  token: string,
  userName?: string | null,
  refreshToken?: string | null,
): void {
  if (Platform.OS === 'android' && token && token !== 'guest-session-token') {
    try {
      NativeModules.SafeWalkService?.updateAuthToken?.(token)?.catch?.(
        () => {},
      );
    } catch {}
    try {
      if (typeof NativeModules.SaforaTriggers?.syncNativeRefreshToken === 'function') {
        if (refreshToken) {
          NativeModules.SaforaTriggers.syncNativeRefreshToken(refreshToken)?.catch?.(
            () => {},
          );
        } else {
          getRefreshToken()
            .then(rt => {
              if (rt) {
                NativeModules.SaforaTriggers?.syncNativeRefreshToken?.(rt)?.catch?.(
                  () => {},
                );
              }
            })
            .catch(() => {});
        }
      }
    } catch {}
    const resolvedName = userName ?? useAuthStore.getState().user?.name ?? null;
    syncNativeSosConfig({ token, userName: resolvedName }).catch(() => {});
    syncContactsToNativeStore({ token, userName: resolvedName }).catch(() => {});
  }
}

function normalizeUser(u: UserProfile): UserProfile {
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
  const age18 =
    u.ageConfirmed18Plus !== undefined
      ? Boolean(u.ageConfirmed18Plus)
      : u.age_confirmed_18_plus !== undefined
        ? Boolean(u.age_confirmed_18_plus)
        : undefined;
  const ageConfirmedAt =
    u.ageConfirmedAt || u.age_confirmed_at || undefined;
  const consents =
    u.consents && typeof u.consents === 'object' ? u.consents : undefined;
  const avatarUrl =
    u.avatarUrl !== undefined
      ? u.avatarUrl || undefined
      : u.avatar_url || undefined;
  const rawDeletionStatus =
    u.deletionStatus !== undefined
      ? u.deletionStatus
      : u.deletion_status !== undefined
        ? u.deletion_status
        : undefined;
  const deletionStatus: 'none' | 'pending_review' | 'cancelled' | undefined =
    rawDeletionStatus === 'none' ||
    rawDeletionStatus === 'pending_review' ||
    rawDeletionStatus === 'cancelled'
      ? rawDeletionStatus
      : undefined;
  const deletionScheduledFor =
    u.deletionScheduledFor !== undefined
      ? u.deletionScheduledFor
      : u.deletion_scheduled_for !== undefined
        ? u.deletion_scheduled_for
        : undefined;
  const deletionRequestedAt =
    u.deletionRequestedAt !== undefined
      ? u.deletionRequestedAt
      : u.deletion_requested_at !== undefined
        ? u.deletion_requested_at
        : undefined;

  return {
    ...u,
    avatarUrl,
    deletionStatus,
    deletion_status: deletionStatus,
    deletionScheduledFor,
    deletion_scheduled_for: deletionScheduledFor,
    deletionRequestedAt,
    deletion_requested_at: deletionRequestedAt,
    termsAcceptedAt: termsAt,
    terms_accepted_at: termsAt,
    ageNoticeAck: ageAck,
    age_notice_ack: ageAck,
    ageConfirmed18Plus: age18,
    age_confirmed_18_plus: age18,
    ageConfirmedAt,
    age_confirmed_at: ageConfirmedAt,
    consents,
  };
}

const PENDING_REPORTS_OWNER_KEY = '@safora_pending_reports_owner_id';
const CHAT_QUEUE_OWNER_KEY = '@safora_chat_queue_owner_id';

const SESSION_DATA_KEYS = [
  '@safora_active_journey_session',
  '@safora_offline_pending_reports',
  '@safora_cached_nearby_hazards',
  '@safora_last_known_location',
  '@safora_custom_emergency_contacts',
  '@safora_recent_places',
  '@safora_pref_guard_mode',
  '@safora_pref_shake_trigger',
];

async function reconcileAccountOwnersOnSignIn(
  incomingUserId: string | number,
  prevUserId?: string | number | null,
): Promise<void> {
  const nextId = String(incomingUserId);
  if (prevUserId && String(prevUserId) !== nextId) {
    await clearUserSessionData({ unregisterFcm: true, revokeRefresh: true });
  }

  const [safetyOwner, reportsOwner, chatOwner] = await Promise.all([
    getSafetyCodesOwnerId(),
    AsyncStorage.getItem(PENDING_REPORTS_OWNER_KEY).catch(() => null),
    AsyncStorage.getItem(CHAT_QUEUE_OWNER_KEY).catch(() => null),
  ]);

  const tasks: Promise<unknown>[] = [];
  if (safetyOwner && safetyOwner !== nextId) {
    tasks.push(clearSafetyCodesOwnerAndData());
  } else if (prevUserId && String(prevUserId) !== nextId) {
    tasks.push(clearSafetyCodesOwnerAndData());
  }

  if (reportsOwner && reportsOwner !== nextId) {
    tasks.push(
      AsyncStorage.removeItem('@safora_offline_pending_reports').catch(() => {}),
      AsyncStorage.removeItem('@safora_cached_nearby_hazards').catch(() => {}),
    );
  }

  if (chatOwner && chatOwner !== nextId) {
    tasks.push(ChatService.clearOfflineQueue().catch(() => {}));
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }

  // Stamp ownership for the newly authenticated user
  await Promise.allSettled([
    AsyncStorage.setItem(SAFETY_CODES_OWNER_KEY, nextId),
    AsyncStorage.setItem(PENDING_REPORTS_OWNER_KEY, nextId),
    AsyncStorage.setItem(CHAT_QUEUE_OWNER_KEY, nextId),
  ]);
}

async function clearUserSessionData(options?: {
  unregisterFcm?: boolean;
  revokeRefresh?: boolean;
  preservePendingReports?: boolean;
  preserveDuressPin?: boolean;
  preserveChatQueue?: boolean;
}): Promise<void> {
  clearProactiveRefreshTimer();
  const isGuest =
    (await AsyncStorage.getItem(STORAGE_KEYS.IS_GUEST).catch(() => null)) ===
    'true';

  if (options?.unregisterFcm) {
    try {
      const token = await getAccessToken();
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

  if (options?.revokeRefresh && !isGuest) {
    try {
      const refreshToken = await getRefreshToken();
      if (refreshToken) {
        await AuthService.logout(refreshToken);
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
      NativeModules.SafeWalkService?.updateAuthToken?.('')?.catch?.(() => {});
      NativeModules.SafeWalkService?.stop?.()?.catch?.(() => {});
    } catch {}
    await Promise.allSettled([stopGuardMode(), clearNativeSosConfig()]);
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
      await clearDuressCodeword();
      await clearSafetyCodesDirty();
      await AsyncStorage.removeItem(SAFETY_CODES_OWNER_KEY);
    } catch {}
  }
  if (!options?.preserveChatQueue) {
    try {
      await ChatService.clearOfflineQueue();
      await AsyncStorage.removeItem(CHAT_QUEUE_OWNER_KEY);
    } catch {}
  }
  try {
    const keysToRemove = options?.preservePendingReports
      ? SESSION_DATA_KEYS.filter(
          key => key !== '@safora_offline_pending_reports',
        )
      : [...SESSION_DATA_KEYS, PENDING_REPORTS_OWNER_KEY];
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

  setToken: async (newToken: string, newRefreshToken?: string) => {
    await setAuthTokens(newToken, newRefreshToken);
    set({ token: newToken, sessionExpired: false });
    if (!_get().isGuest && newToken && newToken !== 'guest-session-token') {
      pushTokenToNativeService(newToken, undefined, newRefreshToken);
      scheduleProactiveRefresh(newToken);
      connectSocket(newToken);
    }
  },

  setUser: async (updatedUser: UserProfile) => {
    const normalized = normalizeUser(updatedUser);
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(normalized));
    } catch {
      // Storage fallback
    }
    set({ user: normalized });
    const activeToken = _get().token;
    if (!_get().isGuest && activeToken && activeToken !== 'guest-session-token') {
      syncNativeSosConfig({
        token: activeToken,
        userName: normalized.name ?? null,
      }).catch(() => {});
    }
  },

  hydrateAuth: async () => {
    try {
      // Adopt any tokens rotated by native Android background SOS before hydrating
      await reconcileTokensWithNative().catch(() => null);
      const [
        storedUser,
        storedToken,
        storedGuest,
        storedOnboarding,
        storedProfiles,
      ] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEYS.USER),
        getAccessToken(),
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
          await clearAuthTokens();
          await Promise.all([
            AsyncStorage.removeItem(STORAGE_KEYS.USER),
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
          if (parsedUser.id != null) {
            const ownerId = String(parsedUser.id);
            const [sOwner, rOwner, cOwner] = await Promise.all([
              AsyncStorage.getItem(SAFETY_CODES_OWNER_KEY).catch(() => null),
              AsyncStorage.getItem(PENDING_REPORTS_OWNER_KEY).catch(() => null),
              AsyncStorage.getItem(CHAT_QUEUE_OWNER_KEY).catch(() => null),
            ]);
            const stamps: Promise<unknown>[] = [];
            if (!sOwner) {
              stamps.push(AsyncStorage.setItem(SAFETY_CODES_OWNER_KEY, ownerId));
            }
            if (!rOwner) {
              stamps.push(AsyncStorage.setItem(PENDING_REPORTS_OWNER_KEY, ownerId));
            }
            if (!cOwner) {
              stamps.push(AsyncStorage.setItem(CHAT_QUEUE_OWNER_KEY, ownerId));
            }
            if (stamps.length > 0) {
              await Promise.allSettled(stamps);
            }
          }
          pushTokenToNativeService(storedToken);
          scheduleProactiveRefresh(storedToken);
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
    bumpAuthSessionGeneration();
    await clearUserSessionData({ unregisterFcm: true });
    const guestUser: User = {
      id: 'guest-user',
      name: 'Guest Explorer',
      email: 'guest@safora.app',
      role: 'user',
    };

    try {
      await clearAuthTokens();
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(guestUser));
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
      const refreshToken = rawUser.refreshToken;
      bumpAuthSessionGeneration();

      const prevUserId = _get().user?.id;
      await reconcileAccountOwnersOnSignIn(user.id, prevUserId);

      await setAuthTokens(token, refreshToken);
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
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

      pushTokenToNativeService(token, user.name, refreshToken);
      scheduleProactiveRefresh(token);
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
      if (!idToken) {
        set({ isLoading: false, error: null });
        return false;
      }
      const rawUser = await AuthService.loginWithGoogle(idToken);
      const user = normalizeUser(rawUser.user);
      const token = rawUser.token;
      const refreshToken = rawUser.refreshToken;
      bumpAuthSessionGeneration();

      const prevUserId = _get().user?.id;
      await reconcileAccountOwnersOnSignIn(user.id, prevUserId);

      await setAuthTokens(token, refreshToken);
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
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

      pushTokenToNativeService(token, user.name, refreshToken);
      scheduleProactiveRefresh(token);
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
      const refreshToken = rawUser.refreshToken;
      bumpAuthSessionGeneration();

      const prevUserId = _get().user?.id;
      await reconcileAccountOwnersOnSignIn(user.id, prevUserId);

      await setAuthTokens(token, refreshToken);
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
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

      pushTokenToNativeService(token, user.name, refreshToken);
      scheduleProactiveRefresh(token);
      connectSocket(token);
      return true;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Registration failed';
      set({ error: msg, isLoading: false });
      return false;
    }
  },

  logout: async (options?: { removeCurrentProfile?: boolean }) => {
    bumpAuthSessionGeneration();
    const currentUser = _get().user;
    await clearUserSessionData({
      unregisterFcm: !options?.removeCurrentProfile,
      revokeRefresh: !options?.removeCurrentProfile,
    });
    GoogleSignInService.signOut().catch(() => {});
    let profiles = _get().savedProfiles;

    if (options?.removeCurrentProfile && currentUser) {
      profiles = profiles.filter(
        p =>
          String(p.id) !== String(currentUser.id) &&
          p.email !== currentUser.email,
      );
      try {
        await AsyncStorage.setItem(
          STORAGE_KEYS.SAVED_PROFILES,
          JSON.stringify(profiles),
        );
      } catch {
        // Fallback
      }
    } else if (
      currentUser &&
      !_get().isGuest &&
      currentUser.id !== 'guest-user'
    ) {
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

    await clearAuthTokens();
    try {
      await Promise.all([
        AsyncStorage.removeItem(STORAGE_KEYS.USER),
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

  updateProfile: async (data: Partial<UserProfile>) => {
    set({ isLoading: true, error: null });
    try {
      const currentUser = _get().user;
      if (!currentUser) throw new Error('No user logged in');

      let updatedUser: UserProfile;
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
          ageConfirmed18Plus: (data as any).ageConfirmed18Plus,
          ageConfirmedAt: (data as any).ageConfirmedAt,
          consents: (data as any).consents,
          termsAcceptedAt: (data as any).termsAcceptedAt,
        });
        const resUser = res.user as UserProfile;
        updatedUser = normalizeUser({
          ...currentUser,
          ...resUser,
          avatarUrl:
            resUser?.avatarUrl !== undefined
              ? resUser.avatarUrl
              : resUser?.avatar_url !== undefined
                ? resUser.avatar_url || undefined
                : data.avatarUrl !== undefined
                  ? data.avatarUrl
                  : currentUser.avatarUrl,
          deletionStatus: (resUser?.deletionStatus !== undefined
            ? resUser.deletionStatus
            : resUser?.deletion_status !== undefined
              ? resUser.deletion_status
              : data.deletionStatus !== undefined
                ? data.deletionStatus
                : currentUser.deletionStatus) as
            | 'none'
            | 'pending_review'
            | 'cancelled'
            | undefined,
          deletionScheduledFor:
            resUser?.deletionScheduledFor !== undefined
              ? resUser.deletionScheduledFor
              : resUser?.deletion_scheduled_for !== undefined
                ? resUser.deletion_scheduled_for
                : data.deletionScheduledFor !== undefined
                  ? data.deletionScheduledFor
                  : currentUser.deletionScheduledFor,
          deletionRequestedAt:
            resUser?.deletionRequestedAt !== undefined
              ? resUser.deletionRequestedAt
              : resUser?.deletion_requested_at !== undefined
                ? resUser.deletion_requested_at
                : data.deletionRequestedAt !== undefined
                  ? data.deletionRequestedAt
                  : currentUser.deletionRequestedAt,
          termsAcceptedAt:
            (res.user as any)?.termsAcceptedAt ??
            (res.user as any)?.terms_accepted_at ??
            (data as any).termsAcceptedAt ??
            (data as any).terms_accepted_at ??
            currentUser.termsAcceptedAt,
          terms_accepted_at:
            (res.user as any)?.terms_accepted_at ??
            (res.user as any)?.termsAcceptedAt ??
            (data as any).terms_accepted_at ??
            (data as any).termsAcceptedAt ??
            currentUser.terms_accepted_at,
          ageNoticeAck:
            (res.user as any)?.ageNoticeAck ??
            (res.user as any)?.age_notice_ack ??
            (data as any).ageNoticeAck ??
            (data as any).age_notice_ack ??
            currentUser.ageNoticeAck,
          age_notice_ack:
            (res.user as any)?.age_notice_ack ??
            (res.user as any)?.ageNoticeAck ??
            (data as any).age_notice_ack ??
            (data as any).ageNoticeAck ??
            currentUser.age_notice_ack,
          ageConfirmed18Plus:
            (res.user as any)?.ageConfirmed18Plus ??
            (res.user as any)?.age_confirmed_18_plus ??
            (data as any).ageConfirmed18Plus ??
            (data as any).age_confirmed_18_plus ??
            currentUser.ageConfirmed18Plus,
          age_confirmed_18_plus:
            (res.user as any)?.age_confirmed_18_plus ??
            (res.user as any)?.ageConfirmed18Plus ??
            (data as any).age_confirmed_18_plus ??
            (data as any).ageConfirmed18Plus ??
            currentUser.age_confirmed_18_plus,
          ageConfirmedAt:
            (res.user as any)?.ageConfirmedAt ??
            (res.user as any)?.age_confirmed_at ??
            (data as any).ageConfirmedAt ??
            currentUser.ageConfirmedAt,
          age_confirmed_at:
            (res.user as any)?.age_confirmed_at ??
            (res.user as any)?.ageConfirmedAt ??
            (data as any).age_confirmed_at ??
            currentUser.age_confirmed_at,
          consents: {
            ...(currentUser.consents || {}),
            ...((data as any).consents || {}),
            ...((res.user as any)?.consents || {}),
          },
        });
      }

      await AsyncStorage.setItem(
        STORAGE_KEYS.USER,
        JSON.stringify(updatedUser),
      );
      set({ user: updatedUser, isLoading: false });
      const activeToken = _get().token;
      if (!_get().isGuest && activeToken && activeToken !== 'guest-session-token') {
        syncNativeSosConfig({
          token: activeToken,
          userName: updatedUser.name ?? null,
        }).catch(() => {});
      }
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

guardianSosService.setCurrentUserIdProvider(
  () => useAuthStore.getState().user?.id ?? null,
);

setTokenRefreshedHandler((newToken: string, newRefreshToken?: string) => {
  const state = useAuthStore.getState();
  if (!state.isAuthenticated || state.isGuest) return;
  useAuthStore.setState({ token: newToken, sessionExpired: false });
  pushTokenToNativeService(newToken, undefined, newRefreshToken);
  scheduleProactiveRefresh(newToken);
  connectSocket(newToken);
});

setUnauthorizedHandler(() => {
  const state = useAuthStore.getState();
  if (state.isGuest || state.sessionExpired) {
    return;
  }
  const gen = bumpAuthSessionGeneration();

  const hasActiveEmergencyOrWalk =
    AudioRecorderService.isCurrentlyRecording() ||
    useJourneyStore.getState().isActive;
  const wasLoggedIn = state.isAuthenticated && !state.isGuest;
  const now = Date.now();

  if (hasActiveEmergencyOrWalk) {
    clearProactiveRefreshTimer();
    clearAuthTokens().catch(() => {});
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
    preserveChatQueue: true,
  }).catch(() => {});
  clearAuthTokens().catch(() => {});
  Promise.all([
    AsyncStorage.removeItem(STORAGE_KEYS.USER),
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
