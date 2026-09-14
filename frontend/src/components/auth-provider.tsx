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
import { api, clearSession, getStoredToken, storeSession } from "@/lib/api";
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
    api
      .me()
      .then((session) => {
        storeSession(session.token);
        setUser(session.user);
      })
      .catch(() => clearSession())
      .finally(() => setLoading(false));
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
