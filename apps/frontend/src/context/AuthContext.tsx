import React, { createContext, useContext, useState, useEffect } from 'react';
import { User } from '@safora/shared-types';
import { authService } from '../services/authService';

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  updateToken: (newToken: string) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => authService.getStoredUser());
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('safora_admin_token'));
  const [isLoading, setIsLoading] = useState<boolean>(() => Boolean(localStorage.getItem('safora_admin_token')));

  useEffect(() => {
    let cancelled = false;

    async function verifySession() {
      if (!token) {
        if (!cancelled) setIsLoading(false);
        return;
      }

      if (!cancelled) setIsLoading(true);
      try {
        const freshUser = await authService.getMe();
        if (!cancelled) {
          setUser(freshUser);
        }
      } catch (err: any) {
        const status = err?.response?.status;
        // Only clear session on explicit unauthorized/forbidden responses.
        // Preserve session across transient network errors, timeouts, or 5xx cold starts.
        if (status === 401 || status === 403) {
          authService.logout();
          if (!cancelled) {
            setUser(null);
            setToken(null);
          }
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    verifySession();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const login = async (email: string, password: string) => {
    const res = await authService.login(email, password, false);
    if (!res.user || (res.user.role !== 'admin' && res.user.role !== 'moderator')) {
      authService.logout();
      const err = new Error('Access Denied: Administrator or Dispatcher privileges required.') as Error & {
        code?: string;
      };
      err.code = 'FORBIDDEN_ROLE';
      throw err;
    }
    if (res.token) {
      localStorage.setItem('safora_admin_token', res.token);
      localStorage.setItem('safora_admin_user', JSON.stringify(res.user));
    }
    setUser(res.user);
    setToken(res.token);
  };

  const logout = () => {
    authService.logout();
    setUser(null);
    setToken(null);
  };

  const updateToken = (newToken: string) => {
    if (!newToken) return;
    localStorage.setItem('safora_admin_token', newToken);
    setToken(newToken);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: Boolean(token),
        isLoading,
        login,
        logout,
        updateToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
