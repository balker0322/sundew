"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, ApiError, clearSession, getStoredToken, storeSession } from "@/lib/api";
import type { AuthSession, AuthUser } from "@/lib/types";
import { setActiveCurrency } from "@/lib/utils";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => void;
  updateSession: (session: AuthSession) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const restore = async () => {
      // A slow or briefly unavailable API must not sign the user out; only an
      // explicit 401 (expired/invalid token) clears the stored session.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const session = await api.me();
          if (cancelled) return;
          storeSession(session.token);
          setUser(session.user);
          return;
        } catch (error) {
          if (cancelled) return;
          if (error instanceof ApiError && error.status === 401) {
            clearSession();
            return;
          }
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
          }
        }
      }
    };
    restore().finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const session = await api.login(email, password);
    storeSession(session.token);
    setUser(session.user);
  }, []);

  const register = useCallback(async (email: string, password: string) => {
    const session = await api.register(email, password);
    storeSession(session.token);
    setUser(session.user);
  }, []);

  const logout = useCallback(() => {
    clearSession();
    setUser(null);
  }, []);

  const updateSession = useCallback((session: AuthSession) => {
    storeSession(session.token);
    setUser(session.user);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, login, register, logout, updateSession }),
    [user, loading, login, register, logout, updateSession],
  );

  // Keep the money formatters in sync with the base commodity (e.g. `USD`,
  // `PHP`). Setting it here means any child rendered below sees the right code.
  setActiveCurrency(user?.base_currency);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthContext(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuthContext must be used within an AuthProvider");
  }
  return context;
}
