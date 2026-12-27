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

export function bumpAuthSessionGeneration(): number {
  authSessionGeneration += 1;
  handling401Generation = null;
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

export async function refreshAccessTokenSingleFlight(
  failedToken?: string | null,
): Promise<RefreshResult> {
  if (refreshPromise) return refreshPromise;

  const isGuest =
    (await AsyncStorage.getItem('@safora_is_guest').catch(() => null)) ===
    'true';
  if (isGuest) return { status: 'invalid' };

  // Adopt any newer tokens rotated by Android background SOS before attempting JS refresh
  await reconcileTokensWithNative().catch(() => null);
  const refreshToken = await getRefreshToken();
  if (!refreshToken) return { status: 'invalid' };

  const staleToken =
    failedToken ?? (await getAccessToken().catch(() => null));
  const startGeneration = authSessionGeneration;

  refreshPromise = axios
    .post<{
      success: boolean;
      token?: string;
      refreshToken?: string;
    }>(
      `${API_BASE_URL}/auth/refresh`,
      { refreshToken },
      { timeout: 30000, headers: { 'Content-Type': 'application/json' } },
    )
    .then(async (res): Promise<RefreshResult> => {
      // Discard result if user logged out / deleted / switched accounts mid-flight
      if (startGeneration !== authSessionGeneration) {
        return { status: 'transient' };
      }
      const nextToken = res.data?.token;
      const nextRefresh = res.data?.refreshToken;
      if (!nextToken || typeof nextToken !== 'string') {
        return { status: 'invalid' };
      }
      await setAuthTokens(nextToken, nextRefresh);
      if (startGeneration !== authSessionGeneration) {
        await clearAuthTokens();
        return { status: 'transient' };
      }
      onTokenRefreshedCallback?.(nextToken, nextRefresh);
      return { status: 'ok', token: nextToken, refreshToken: nextRefresh };
    })
    .catch(async (err: any): Promise<RefreshResult> => {
      if (startGeneration !== authSessionGeneration) {
        return { status: 'transient' };
      }
      const status = err?.response?.status;
      if (status === 401 || status === 403) {
        const code = err?.response?.data?.code;
        if (code === 'TOKEN_ALREADY_ROTATED') {
          await reconcileTokensWithNative().catch(() => null);
          const latestToken = await getAccessToken().catch(() => null);
          if (
            startGeneration === authSessionGeneration &&
            latestToken &&
            latestToken !== 'guest-session-token' &&
            Boolean(staleToken) &&
            latestToken !== staleToken
          ) {
            return { status: 'ok', token: latestToken };
          }
          return { status: 'transient' };
        }
        return { status: 'invalid' };
      }
      // Offline, timeout, DNS drop, or Render 5xx cold start: NEVER log out!
      return { status: 'transient' };
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
}

// Attach JWT Bearer token from Keychain if present
apiClient.interceptors.request.use(async config => {
  try {
    const isGuest = (await AsyncStorage.getItem('@safora_is_guest')) === 'true';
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
  '/auth/otp',
  '/auth/verify-otp',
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
        const isGuest =
          (await AsyncStorage.getItem('@safora_is_guest')) === 'true';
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
