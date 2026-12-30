import axios, { AxiosHeaders, AxiosRequestConfig } from 'axios';

// Defaults to live Render backend, or local dev if specified in .env
export const API_BASE_URL =
  import.meta.env.VITE_API_URL || 'https://safora-backend.onrender.com/api';

export const TOKEN_KEY = 'safora_admin_token';
export const REFRESH_TOKEN_KEY = 'safora_admin_refresh_token';
export const USER_KEY = 'safora_admin_user';

export async function parseBlobErrorMessage(
  err: any,
  fallback: string
): Promise<string> {
  try {
    if (err?.response?.data instanceof Blob) {
      const text = await err.response.data.text();
      const parsed = JSON.parse(text);
      if (parsed?.message && typeof parsed.message === 'string') {
        return parsed.message;
      }
      if (parsed?.error && typeof parsed.error === 'string') {
        return parsed.error;
      }
    } else if (err?.response?.data?.message) {
      return err.response.data.message;
    }
  } catch {
    // Fall back to default message if blob isn't JSON
  }
  return fallback;
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000, // 30s timeout to handle free-tier cold starts
  headers: {
    'Content-Type': 'application/json',
  },
});

let tokenRefreshedCallback: ((token: string, user?: unknown) => void) | null = null;
let sessionClearedCallback: (() => void) | null = null;
let refreshPromise: Promise<RefreshResult> | null = null;

type RefreshResult =
  | { status: 'ok'; token: string }
  | { status: 'invalid' }
  | { status: 'transient' };

export function setAuthCallbacks(callbacks: {
  onTokenRefreshed?: (token: string, user?: unknown) => void;
  onSessionCleared?: () => void;
}): void {
  tokenRefreshedCallback = callbacks.onTokenRefreshed || null;
  sessionClearedCallback = callbacks.onSessionCleared || null;
}

// Request interceptor: Attach operator's JWT token
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token && config.headers) {
      const headers = AxiosHeaders.from(config.headers as any);
      headers.set('Authorization', `Bearer ${token}`);
      config.headers = headers;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

const AUTH_401_EXCLUDED_PATHS = [
  '/auth/login',
  '/auth/google',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/change-password',
];

function isExcludedAuthRequest(url?: string): boolean {
  if (!url) return false;
  const rawPath = url.split('?')[0].replace(/\/+$/, '');
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  return AUTH_401_EXCLUDED_PATHS.some(
    (excluded) => path === excluded || path.endsWith(excluded)
  );
}

function clearStoredSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  if (sessionClearedCallback) {
    sessionClearedCallback();
    return;
  }
  if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
    window.location.assign('/login');
  }
}

async function runLockedRefresh(failedToken?: string | null): Promise<RefreshResult> {
  // If another tab already rotated the token while we waited for the lock, reuse it!
  const currentToken = localStorage.getItem(TOKEN_KEY);
  if (currentToken && failedToken && currentToken !== failedToken) {
    return { status: 'ok', token: currentToken };
  }

  const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
  if (!refreshToken) return { status: 'invalid' };

  try {
    const res = await axios.post<{
      success: boolean;
      token?: string;
      refreshToken?: string;
      user?: unknown;
    }>(
      `${API_BASE_URL}/auth/refresh`,
      { refreshToken },
      { timeout: 30000, headers: { 'Content-Type': 'application/json' } }
    );
    const nextToken = res.data?.token;
    const nextRefresh = res.data?.refreshToken;
    const nextUser = res.data?.user as { role?: string } | undefined;
    if (!nextToken || typeof nextToken !== 'string') {
      return { status: 'invalid' };
    }
    if (
      nextUser &&
      typeof nextUser === 'object' &&
      nextUser.role !== 'admin' &&
      nextUser.role !== 'moderator'
    ) {
      return { status: 'invalid' };
    }
    // Abort persistence if the user logged out or another session replaced this refresh token mid-flight
    if (localStorage.getItem(REFRESH_TOKEN_KEY) !== refreshToken) {
      return { status: 'transient' };
    }
    localStorage.setItem(TOKEN_KEY, nextToken);
    if (nextRefresh && typeof nextRefresh === 'string') {
      localStorage.setItem(REFRESH_TOKEN_KEY, nextRefresh);
    }
    if (nextUser) {
      localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    }
    tokenRefreshedCallback?.(nextToken, nextUser);
    return { status: 'ok', token: nextToken };
  } catch (err: any) {
    const status = err?.response?.status;
    const code = err?.response?.data?.code;
    // 10s grace retryable rotation race across tabs (409 new, 401 legacy): reuse latest token
    if (status === 409 || code === 'TOKEN_ALREADY_ROTATED') {
      for (const delayMs of [0, 180, 320, 500]) {
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        const latest = localStorage.getItem(TOKEN_KEY);
        if (latest && (!failedToken || latest !== failedToken)) {
          tokenRefreshedCallback?.(latest);
          return { status: 'ok', token: latest };
        }
      }
      return { status: 'transient' };
    }
    if (status === 401 || status === 403) {
      // Do not invalidate if another tab already replaced this refresh token
      if (localStorage.getItem(REFRESH_TOKEN_KEY) !== refreshToken) {
        return { status: 'transient' };
      }
      return { status: 'invalid' };
    }
    // Offline, timeout, DNS failure, or Render 5xx cold start: keep session alive!
    return { status: 'transient' };
  }
}

export async function performSingleFlightRefresh(
  failedToken?: string | null
): Promise<RefreshResult> {
  if (refreshPromise) return refreshPromise;

  const execute = async (): Promise<RefreshResult> => {
    const locks = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
    if (locks && typeof locks.request === 'function') {
      return locks.request('safora_admin_auth_refresh', () =>
        runLockedRefresh(failedToken)
      );
    }
    return runLockedRefresh(failedToken);
  };

  refreshPromise = execute().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

// Response interceptor: Single-flight refresh once on 401, retry original request
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config as
      | (AxiosRequestConfig & { _retry?: boolean })
      | undefined;

    if (
      error.response?.status === 401 &&
      originalRequest &&
      !isExcludedAuthRequest(originalRequest.url)
    ) {
      const failedAuth = AxiosHeaders.from(originalRequest.headers as any).get(
        'Authorization'
      );
      const failedToken =
        typeof failedAuth === 'string' && failedAuth.startsWith('Bearer ')
          ? failedAuth.slice(7)
          : null;

      if (!originalRequest._retry && localStorage.getItem(REFRESH_TOKEN_KEY)) {
        originalRequest._retry = true;
        const result = await performSingleFlightRefresh(failedToken);
        if (result.status === 'ok') {
          const headers = AxiosHeaders.from(originalRequest.headers as any);
          headers.set('Authorization', `Bearer ${result.token}`);
          originalRequest.headers = headers;
          return apiClient(originalRequest);
        }
        if (result.status === 'transient') {
          return Promise.reject(error);
        }
      }

      const currentStored = localStorage.getItem(TOKEN_KEY);
      if (!failedToken || currentStored === failedToken) {
        clearStoredSession();
      }
    }
    return Promise.reject(error);
  }
);
