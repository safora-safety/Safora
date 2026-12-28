import { apiClient, TOKEN_KEY, REFRESH_TOKEN_KEY, USER_KEY } from './api';
import { User } from '@safora/shared-types';

export interface AuthResponse {
  success: boolean;
  message?: string;
  token: string;
  refreshToken?: string;
  user: User;
}

export const authService = {
  async login(email: string, password: string, persist = true): Promise<AuthResponse> {
    const response = await apiClient.post<AuthResponse>('/auth/login', {
      email,
      password,
    });
    if (persist && response.data.token) {
      localStorage.setItem(TOKEN_KEY, response.data.token);
      if (response.data.refreshToken) {
        localStorage.setItem(REFRESH_TOKEN_KEY, response.data.refreshToken);
      }
      localStorage.setItem(USER_KEY, JSON.stringify(response.data.user));
    }
    return response.data;
  },

  async getMe(): Promise<User> {
    const response = await apiClient.get<{ success: boolean; user: User }>('/auth/me');
    return response.data.user;
  },

  logout(refreshTokenOverride?: string, clearLocal = true): void {
    const refreshToken = refreshTokenOverride || localStorage.getItem(REFRESH_TOKEN_KEY);
    if (refreshToken) {
      apiClient
        .post('/auth/logout', { refreshToken })
        .catch(() => {
          // Best-effort server revocation
        });
    }
    if (clearLocal) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  },

  getStoredUser(): User | null {
    const userStr = localStorage.getItem(USER_KEY);
    if (!userStr) return null;
    try {
      return JSON.parse(userStr);
    } catch {
      return null;
    }
  },

  isAuthenticated(): boolean {
    return Boolean(localStorage.getItem(TOKEN_KEY));
  },
};
