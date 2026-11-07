import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { ERROR_CODES, type LoginInput, type SignupInput } from '@raseed/shared';
import { ApiError, apiFetch } from '../api/client';
import { setLocale } from '../i18n';
import { getDeviceId } from './deviceId';

interface SessionUser {
  id: string;
  name: string;
  role: string;
  locale: 'en' | 'ar';
  homeProjectId: string | null;
}
interface SessionCompany { id: string; name: string; defaultLocale: string }
export interface Session { accessToken: string; user: SessionUser; company: SessionCompany }

/** Why the user is signed out when it is not their own doing. */
export type SignedOutNotice = typeof ERROR_CODES.SESSION_REPLACED;

interface AuthValue {
  session: Session | null;
  loading: boolean;
  /** Set when another device took over the account; Login renders it. */
  notice: SignedOutNotice | null;
  signup: (input: SignupInput) => Promise<void>;
  login: (input: Omit<LoginInput, 'deviceId'>) => Promise<void>;
  logout: () => Promise<void>;
  /** apiFetch with the current token, and SESSION_REPLACED handled centrally. */
  authedFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Held in state only -- never localStorage, where any injected script could
  // read it. The httpOnly refresh cookie is what survives a reload.
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<SignedOutNotice | null>(null);
  const token = session?.accessToken;

  const adopt = useCallback(async (next: Session) => {
    setNotice(null);
    setSession(next);
    await setLocale(next.user.locale);
  }, []);

  const signup = useCallback(async (input: SignupInput) => {
    setLoading(true);
    try {
      await adopt(await apiFetch<Session>('/auth/signup', { method: 'POST', body: JSON.stringify(input) }));
    } finally {
      setLoading(false);
    }
  }, [adopt]);

  const login = useCallback(async (input: Omit<LoginInput, 'deviceId'>) => {
    setLoading(true);
    try {
      const body = JSON.stringify({ ...input, deviceId: getDeviceId() });
      await adopt(await apiFetch<Session>('/auth/login', { method: 'POST', body }));
    } finally {
      setLoading(false);
    }
  }, [adopt]);

  const authedFetch = useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
      try {
        return await apiFetch<T>(path, init, token);
      } catch (error) {
        // Signing in elsewhere is the expected outcome of device binding, not a
        // failure: end the session and let Login explain it.
        if (error instanceof ApiError && error.code === ERROR_CODES.SESSION_REPLACED) {
          setSession(null);
          setNotice(ERROR_CODES.SESSION_REPLACED);
        }
        throw error;
      }
    },
    [token],
  );

  const logout = useCallback(async () => {
    try {
      await authedFetch('/auth/logout', { method: 'POST' });
    } catch {
      // Whatever the server says, this device is done with the session.
    } finally {
      setSession(null);
    }
  }, [authedFetch]);

  const value = useMemo<AuthValue>(
    () => ({ session, loading, notice, signup, login, logout, authedFetch }),
    [session, loading, notice, signup, login, logout, authedFetch],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
