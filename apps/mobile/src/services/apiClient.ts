import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Live Render backend (works on both emulator and real devices)
export const API_BASE_URL = 'https://safora-backend.onrender.com/api';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000, // 30s – Render free-tier cold-starts can take 15-30s
  headers: {
    'Content-Type': 'application/json',
  },
});

let onUnauthorizedCallback: (() => void) | null = null;
let isHandling401 = false;

export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorizedCallback = fn;
}

// Attach JWT Bearer token if present
apiClient.interceptors.request.use(async config => {
  try {
    const isGuest = (await AsyncStorage.getItem('@safora_is_guest')) === 'true';
    const token = await AsyncStorage.getItem('@safora_token');
    if (
      !isGuest &&
      token &&
      token !== 'guest-session-token' &&
      config.headers
    ) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    if (
      typeof FormData !== 'undefined' &&
      config.data instanceof FormData &&
      config.headers
    ) {
      delete config.headers['Content-Type'];
    }
  } catch {
    // Continue without token
  }
  return config;
});

// Response interceptor: Detect expired/revoked JWT tokens
apiClient.interceptors.response.use(
  response => response,
  async error => {
    if (error.response?.status === 401) {
      try {
        const isGuest =
          (await AsyncStorage.getItem('@safora_is_guest')) === 'true';
        if (isGuest) {
          // Do not kick out or clear session for guests
          return Promise.reject(error);
        }
      } catch {
        // Fallback
      }

      const url = error.config?.url || '';
      const skipAuthLogout =
        Boolean((error.config as any)?.skipAuthLogout) ||
        Boolean(error.config?.headers?.['X-Skip-Auth-Logout']) ||
        Boolean(error.config?.headers?.['x-skip-auth-logout']);
      const isAuthEndpoint =
        url.includes('/auth/login') ||
        url.includes('/auth/register') ||
        url.includes('/auth/google') ||
        url.includes('/auth/change-password') ||
        url.includes('/users/fcm-token');

      if (!skipAuthLogout && !isAuthEndpoint && !isHandling401) {
        isHandling401 = true;
        try {
          await AsyncStorage.removeItem('@safora_token');
        } catch {
          // Fallback
        }

        if (onUnauthorizedCallback) {
          onUnauthorizedCallback();
        }

        setTimeout(() => {
          isHandling401 = false;
        }, 3000);
      }
    }
    return Promise.reject(error);
  },
);
