import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { User } from '@safora/shared-types';
import { authService } from '../services/authService';
import {
  setAuthCallbacks,
  TOKEN_KEY,
  REFRESH_TOKEN_KEY,
  USER_KEY,
} from '../services/api';

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
  updateToken: (newToken: string, newRefreshToken?: string) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => authService.getStoredUser());
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [isLoading, setIsLoading] = useState<boolean>(() =>
    Boolean(localStorage.getItem(TOKEN_KEY) && !authService.getStoredUser())
  );
  const initialVerifiedRef = useRef(false);

  useEffect(() => {
    setAuthCallbacks({
      onTokenRefreshed: (newToken: string, freshUser?: unknown) => {
        if (freshUser && typeof freshUser === 'object') {
          setUser(freshUser as User);
        }
        setToken(newToken);
      },
      onSessionCleared: () => {
        initialVerifiedRef.current = false;
        setUser(null);
        setToken(null);
        setIsLoading(false);
      },
    });

    const onStorage = (evt: StorageEvent) => {
      if (evt.key === null) {
        if (!localStorage.getItem(TOKEN_KEY)) {
          initialVerifiedRef.current = false;
          setUser(null);
          setToken(null);
          setIsLoading(false);
        }
      } else if (evt.key === TOKEN_KEY) {
        if (!evt.newValue) {
          initialVerifiedRef.current = false;
          setUser(null);
          setToken(null);
          setIsLoading(false);
        } else {
          if (evt.oldValue !== evt.newValue) {
            initialVerifiedRef.current = false;
          }
          setToken(evt.newValue);
        }
      } else if (evt.key === REFRESH_TOKEN_KEY && !evt.newValue) {
        initialVerifiedRef.current = false;
        setUser(null);
        setToken(null);
        setIsLoading(false);
      } else if (evt.key === USER_KEY) {
        if (!evt.newValue) {
          initialVerifiedRef.current = false;
          setUser(null);
        } else {
          try {
            const parsed = JSON.parse(evt.newValue) as User;
            if (parsed.role !== 'admin' && parsed.role !== 'moderator') {
              initialVerifiedRef.current = false;
              setUser(null);
              setToken(null);
              setIsLoading(false);
            } else {
              setUser(parsed);
            }
          } catch {
            // Ignore malformed JSON
          }
        }
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      setAuthCallbacks({});
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function verifySession() {
      if (!token) {
        initialVerifiedRef.current = false;
        if (!cancelled) setIsLoading(false);
        return;
      }

      // Only show full-page loading gate on initial cold-start bootstrap without cached user.
      // Silent 15-min token refreshes must NOT unmount admin routes or wipe UI state.
      const shouldShowLoader = !initialVerifiedRef.current && !user;
      if (shouldShowLoader && !cancelled) {
        setIsLoading(true);
      }

      if (initialVerifiedRef.current) {
        return;
      }

      try {
        const freshUser = await authService.getMe();
        if (!freshUser || (freshUser.role !== 'admin' && freshUser.role !== 'moderator')) {
          if (cancelled) return;
          authService.logout();
          initialVerifiedRef.current = false;
          setUser(null);
          setToken(null);
          return;
        }
        if (!cancelled) {
          initialVerifiedRef.current = true;
          setUser(freshUser);
          localStorage.setItem(USER_KEY, JSON.stringify(freshUser));
        }
      } catch (err: any) {
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          authService.logout();
          if (!cancelled) {
            initialVerifiedRef.current = false;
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
      authService.logout(res.refreshToken, false);
      const err = new Error('Access Denied: Administrator or Dispatcher privileges required.') as Error & {
        code?: string;
      };
      err.code = 'FORBIDDEN_ROLE';
      throw err;
    }
    if (res.token) {
      localStorage.setItem(TOKEN_KEY, res.token);
      if (res.refreshToken) {
        localStorage.setItem(REFRESH_TOKEN_KEY, res.refreshToken);
      }
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    }
    initialVerifiedRef.current = true;
    setUser(res.user);
    setToken(res.token);
  };

  const logout = () => {
    authService.logout();
    initialVerifiedRef.current = false;
    setUser(null);
    setToken(null);
  };

  const updateToken = (newToken: string, newRefreshToken?: string) => {
    if (!newToken) return;
    localStorage.setItem(TOKEN_KEY, newToken);
    if (newRefreshToken) {
      localStorage.setItem(REFRESH_TOKEN_KEY, newRefreshToken);
    }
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
