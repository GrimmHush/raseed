import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { DEFAULT_TIMEZONE, ERROR_CODES, type LoginInput, type SignupInput } from '@raseed/shared';
import { ApiError, apiFetch } from '../api/client';
import { setLocale } from '../i18n';
import { clearKnown, ownerKey } from './alertStore';
import { getDeviceId } from './deviceId';

interface SessionUser {
  id: string;
  name: string;
  role: string;
  locale: 'en' | 'ar';
  homeProjectId: string | null;
}
interface SessionCompany {
  id: string;
  name: string;
  defaultLocale: string;
  /** D-024: the IANA zone the server counts days in; the item card dates its rows in it. */
  timezone: string;
}
export interface Session { accessToken: string; user: SessionUser; company: SessionCompany }

/** Why the user is signed out when it is not their own doing. Each is a key in errors.json. */
export type SignedOutNotice =
  | typeof ERROR_CODES.SESSION_REPLACED
  | typeof ERROR_CODES.ACCOUNT_INACTIVE
  | typeof ERROR_CODES.UNAUTHENTICATED;

interface AuthValue {
  session: Session | null;
  /** A submit (signup or login) is in flight. */
  loading: boolean;
  /** The boot-time attempt to restore a session from the refresh cookie is in flight. */
  restoring: boolean;
  notice: SignedOutNotice | null;
  signup: (input: SignupInput) => Promise<void>;
  login: (input: Omit<LoginInput, 'deviceId'>) => Promise<void>;
  logout: () => Promise<void>;
  /**
   * apiFetch with the current token. Refreshes once on an expired token and
   * retries; signs out on SESSION_REPLACED and ACCOUNT_INACTIVE.
   */
  authedFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
  /**
   * Takes company settings the user just saved into the session, so the new timezone applies at once
   * rather than after the next refresh.
   */
  updateSessionCompany: (patch: Partial<Pick<SessionCompany, 'name' | 'timezone'>>) => void;
}

const AuthContext = createContext<AuthValue | null>(null);

/** Codes that will never succeed on retry: end the session straight away. */
function terminalNotice(error: unknown): SignedOutNotice | null {
  if (!(error instanceof ApiError)) return null;
  return error.code === ERROR_CODES.SESSION_REPLACED || error.code === ERROR_CODES.ACCOUNT_INACTIVE
    ? error.code
    : null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Held in state only -- never localStorage, where any injected script could
  // read it. The httpOnly refresh cookie is what survives a reload.
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [notice, setNotice] = useState<SignedOutNotice | null>(null);
  const token = session?.accessToken;
  // The alert total is one user's: drop it whenever the session ends or another user is adopted.
  const owner = ownerKey(session);
  useEffect(() => { clearKnown(); }, [owner]);

  // Single flight: StrictMode's double mount, or several calls expiring at once,
  // share one /auth/refresh request instead of racing the rotating cookie.
  const inflight = useRef<Promise<Session> | null>(null);
  const refreshSession = useCallback((): Promise<Session> => {
    inflight.current ??= apiFetch<Session>('/auth/refresh', { method: 'POST', body: '{}' }).finally(() => {
      inflight.current = null;
    });
    return inflight.current;
  }, []);

  useEffect(() => {
    let active = true;
    refreshSession()
      // Deliberately not `adopt`: that calls setLocale, which could undo a
      // language toggle that failed to persist to the server.
      .then((restored) => { if (active) setSession(restored); })
      .catch((error: unknown) => {
        const why = terminalNotice(error);
        if (active && why) setNotice(why);
        // Anything else (no cookie, expired, offline): stay signed out.
      })
      .finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  }, [refreshSession]);

  const endSession = useCallback((why: SignedOutNotice) => {
    setSession(null);
    setNotice(why);
  }, []);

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
        const terminal = terminalNotice(error);
        if (terminal) {
          // Signing in elsewhere (or being deactivated) is an expected outcome,
          // not a failure: end the session and let Login explain it.
          endSession(terminal);
          throw error;
        }
        if (!(error instanceof ApiError) || error.code !== ERROR_CODES.UNAUTHENTICATED) throw error;

        // Access tokens last 15 minutes, so this is the normal case on a long
        // shift: refresh once and replay the call.
        let fresh: Session;
        try {
          fresh = await refreshSession();
        } catch (refreshError) {
          endSession(terminalNotice(refreshError) ?? ERROR_CODES.UNAUTHENTICATED);
          throw error;
        }
        setSession(fresh);
        try {
          return await apiFetch<T>(path, init, fresh.accessToken);
        } catch (retryError) {
          const why = terminalNotice(retryError);
          if (why) endSession(why);
          throw retryError;
        }
      }
    },
    [token, refreshSession, endSession],
  );

  const logout = useCallback(async () => {
    try {
      // Through authedFetch so an expired token is refreshed first: the server
      // clears the refresh cookie on logout, and a failed call would leave it
      // valid and the next reload would sign the user straight back in.
      await authedFetch('/auth/logout', { method: 'POST' });
    } catch {
      // Whatever the server says, this device is done with the session.
    } finally {
      setSession(null);
      // A deliberate logout needs no "please log in" notice; a replaced session still does.
      setNotice((current) => (current === ERROR_CODES.UNAUTHENTICATED ? null : current));
    }
  }, [authedFetch]);

  const updateSessionCompany = useCallback((patch: Partial<Pick<SessionCompany, 'name' | 'timezone'>>) => {
    setSession((current) => (current ? { ...current, company: { ...current.company, ...patch } } : current));
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ session, loading, restoring, notice, signup, login, logout, authedFetch, updateSessionCompany }),
    [session, loading, restoring, notice, signup, login, logout, authedFetch, updateSessionCompany],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/**
 * D-024: the company's IANA zone. Every day the web shows (`dayInZone`) and every day a date input
 * offers or sends is read in it, never in the device's zone and never by slicing an ISO string.
 * Falls back to the default zone only while no session is loaded, when nothing is shown.
 */
export function useCompanyTimeZone(): string {
  return useAuth().session?.company.timezone ?? DEFAULT_TIMEZONE;
}
