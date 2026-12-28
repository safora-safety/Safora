import axios, { AxiosHeaders, AxiosRequestConfig } from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clearAuthTokens,
  getAccessToken,
  getRefreshToken,
  reconcileTokensWithNative,
  setAuthTokens,
} from './tokenService';

// Live Render backend (works on both emulator and real devices)
export const API_BASE_URL = 'https://safora-backend.onrender.com/api';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000, // 30s – Render free-tier cold-starts can take 15-30s
  headers: {
    'Content-Type': 'application/json',
  },
});

export type RefreshResult =
  | { status: 'ok'; token: string; refreshToken?: string }
  | { status: 'invalid' }
  | { status: 'transient' };

let onUnauthorizedCallback: (() => void) | null = null;
let onTokenRefreshedCallback:
  | ((accessToken: string, refreshToken?: string) => void)
  | null = null;
let handling401Generation: number | null = null;
let refreshPromise: Promise<RefreshResult> | null = null;
let authSessionGeneration = 0;
let cachedIsGuest: { value: boolean; ts: number } | null = null;
const GUEST_CACHE_TTL_MS = 2000;

async function readIsGuestCached(): Promise<boolean> {
  const now = Date.now();
  if (cachedIsGuest && now - cachedIsGuest.ts < GUEST_CACHE_TTL_MS) {
    return cachedIsGuest.value;
  }
  const value =
    (await AsyncStorage.getItem('@safora_is_guest').catch(() => null)) ===
    'true';
  cachedIsGuest = { value, ts: now };
  return value;
}

export function bumpAuthSessionGeneration(): number {
  authSessionGeneration += 1;
  handling401Generation = null;
  cachedIsGuest = null;
  return authSessionGeneration;
}

export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorizedCallback = fn;
}

export function setTokenRefreshedHandler(
  fn: (accessToken: string, refreshToken?: string) => void,
): void {
  onTokenRefreshedCallback = fn;
}

export function refreshAccessTokenSingleFlight(
  failedToken?: string | null,
): Promise<RefreshResult> {
  if (refreshPromise) return refreshPromise;

  const startGeneration = authSessionGeneration;

  // Assign refreshPromise SYNCHRONOUSLY before any await so concurrent 401s never send duplicate /auth/refresh POSTs
  refreshPromise = (async (): Promise<RefreshResult> => {
    const isGuest = await readIsGuestCached();
    if (isGuest) return { status: 'invalid' };

    // Snapshot staleToken BEFORE adopting any newer native token
    const staleToken =
      failedToken ?? (await getAccessToken().catch(() => null));

    // Adopt any newer tokens rotated by Android background SOS before attempting JS refresh
    const reconciled = await reconcileTokensWithNative().catch(() => null);
    if (startGeneration !== authSessionGeneration) {
      return { status: 'transient' };
    }
    if (
      reconciled?.adopted &&
      reconciled.token &&
      reconciled.token !== 'guest-session-token' &&
      reconciled.token !== staleToken
    ) {
      onTokenRefreshedCallback?.(
        reconciled.token,
        reconciled.refreshToken ?? undefined,
      );
      return {
        status: 'ok',
        token: reconciled.token,
        refreshToken: reconciled.refreshToken ?? undefined,
      };
    }

    const refreshToken = await getRefreshToken();
    if (!refreshToken) return { status: 'invalid' };

    try {
      const res = await axios.post<{
        success: boolean;
        token?: string;
        refreshToken?: string;
      }>(
        `${API_BASE_URL}/auth/refresh`,
        { refreshToken },
        { timeout: 30000, headers: { 'Content-Type': 'application/json' } },
      );

      // Discard result if user logged out / deleted / switched accounts mid-flight
      if (startGeneration !== authSessionGeneration) {
        return { status: 'transient' };
      }
      const nextToken = res.data?.token;
      const nextRefresh = res.data?.refreshToken;
      if (!nextToken || typeof nextToken !== 'string') {
        return { status: 'invalid' };
      }
      // Double-check generation right before persisting so we never clobber a newer login
      if (startGeneration !== authSessionGeneration) {
        return { status: 'transient' };
      }
      await setAuthTokens(nextToken, nextRefresh);
      if (startGeneration !== authSessionGeneration) {
        return { status: 'transient' };
      }
      onTokenRefreshedCallback?.(nextToken, nextRefresh);
      return { status: 'ok', token: nextToken, refreshToken: nextRefresh };
    } catch (err: any) {
      if (startGeneration !== authSessionGeneration) {
        return { status: 'transient' };
      }
      const status = err?.response?.status;
      const code = err?.response?.data?.code;
      if (status === 409 || code === 'TOKEN_ALREADY_ROTATED') {
        // Retry adopting rotated token briefly while the winning writer finishes persisting
        for (const delayMs of [0, 180, 320]) {
          if (delayMs > 0) {
            await new Promise<void>(resolve => setTimeout(resolve, delayMs));
          }
          if (startGeneration !== authSessionGeneration) {
            return { status: 'transient' };
          }
          await reconcileTokensWithNative().catch(() => null);
          const [latestToken, latestRefresh] = await Promise.all([
            getAccessToken().catch(() => null),
            getRefreshToken().catch(() => null),
          ]);
          if (
            latestToken &&
            latestToken !== 'guest-session-token' &&
            Boolean(staleToken) &&
            latestToken !== staleToken
          ) {
            onTokenRefreshedCallback?.(latestToken, latestRefresh ?? undefined);
            return {
              status: 'ok',
              token: latestToken,
              refreshToken: latestRefresh ?? undefined,
            };
          }
        }
        return { status: 'transient' };
      }
      if (status === 401 || status === 403) {
        return { status: 'invalid' };
      }
      // Offline, timeout, DNS drop, or Render 5xx cold start: NEVER log out!
      return { status: 'transient' };
    }
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

// Attach JWT Bearer token from Keychain if present
apiClient.interceptors.request.use(async config => {
  try {
    const isGuest = await readIsGuestCached();
    const headers = AxiosHeaders.from(config.headers as any);
    if (!isGuest) {
      const token = await getAccessToken();
      if (token && token !== 'guest-session-token') {
        headers.set('Authorization', `Bearer ${token}`);
      }
    }
    if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
      headers.delete('Content-Type');
    }
    config.headers = headers;
  } catch {
    // Continue without token
  }
  return config;
});

const EXCLUDED_AUTH_PATHS = [
  '/auth/login',
  '/auth/register',
  '/auth/google',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/change-password',
  '/auth/account',
];

function isExcludedAuthPath(url?: string): boolean {
  if (!url) return false;
  const rawPath = url.split('?')[0].replace(/\/+$/, '');
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  return EXCLUDED_AUTH_PATHS.some(
    excluded => path === excluded || path.endsWith(excluded),
  );
}

// Response interceptor: Single-flight refresh once on 401, retry original request
apiClient.interceptors.response.use(
  response => response,
  async error => {
    const originalRequest = error.config as
      | (AxiosRequestConfig & { _retry?: boolean; skipAuthLogout?: boolean })
      | undefined;

    if (error.response?.status === 401 && originalRequest) {
      try {
        const isGuest = await readIsGuestCached();
        if (isGuest) {
          return Promise.reject(error);
        }
      } catch {
        // Fallback
      }

      const url = originalRequest.url || '';
      const hdrs = AxiosHeaders.from(originalRequest.headers as any);
      const skipAuthLogout =
        Boolean(originalRequest.skipAuthLogout) ||
        Boolean(hdrs.get('X-Skip-Auth-Logout'));

      if (!skipAuthLogout && !isExcludedAuthPath(url)) {
        if (!originalRequest._retry) {
          originalRequest._retry = true;
          const failedAuth = hdrs.get('Authorization');
          const failedToken =
            typeof failedAuth === 'string' && failedAuth.startsWith('Bearer ')
              ? failedAuth.slice(7)
              : null;
          const result = await refreshAccessTokenSingleFlight(failedToken);
          if (result.status === 'ok') {
            const retryHeaders = AxiosHeaders.from(originalRequest.headers as any);
            retryHeaders.set('Authorization', `Bearer ${result.token}`);
            originalRequest.headers = retryHeaders;
            return apiClient(originalRequest);
          }
          if (result.status === 'transient') {
            return Promise.reject(error);
          }
        }

        const currentGen = authSessionGeneration;
        if (handling401Generation !== currentGen) {
          handling401Generation = currentGen;
          try {
            await clearAuthTokens();
          } catch {
            // Fallback
          }

          if (onUnauthorizedCallback) {
            onUnauthorizedCallback();
          }

          setTimeout(() => {
            if (handling401Generation === currentGen) {
              handling401Generation = null;
            }
          }, 3000);
        }
      }
    }
    return Promise.reject(error);
  },
);
