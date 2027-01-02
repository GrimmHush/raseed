import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import {
  DEFAULT_CURRENCY, DEFAULT_TIMEZONE, ERROR_CODES, type CurrencyValue, type LoginInput, type MfaVerifyInput, type MfaVerifyResult,
  type SignupInput,
} from '@raseed/shared';
import {
  ApiError, NETWORK_ERROR, REQUEST_TIMEOUT_MS, USER_CHANGED, apiFetch, clearRecentRequestIds, isGatewayError, withTimeout, type FetchOptions,
} from '../api/client';
import { setLocale } from '../i18n';
import { pingServer } from '../offline/connectivity';
import { keptCounts } from '../offline/keptCounts';
import {
  clearSessionData, isLogoutPending, readSnapshot, requestPersistentStorage, saveSnapshot, setLogoutPending,
} from '../offline/session';
import { clearSearchMemo } from '../offline/search';
import { clearKnown, ownerKey } from './alertStore';
import { resolveDeviceId } from './deviceId';
import { lastLogOut, tellLogOut } from './loggedOut';

interface SessionUser {
  id: string;
  name: string;
  role: string;
  locale: 'en' | 'ar';
  homeProjectId: string | null;
  /**
   * M8 Task 9/10: the password is a temporary one (set by MANAGEMENT at creation or reset). Until it is
   * changed the server answers 403 PASSWORD_CHANGE_REQUIRED almost everywhere, so every screen sends the
   * user to /account/password. Absent in a snapshot from before the flag existed: read as false.
   */
  mustChangePassword?: boolean;
}
interface SessionCompany {
  id: string;
  name: string;
  defaultLocale: string;
  /** D-024: the IANA zone the server counts days in; the item card dates its rows in it. */
  timezone: string;
  /** The label shown beside amounts. Absent in a session or snapshot from before the setting existed: read as KES. */
  currency?: CurrencyValue;
}
export interface Session {
  /** Empty in offline mode (D-046): the session then comes from the IndexedDB snapshot, which holds no token. */
  accessToken: string;
  user: SessionUser;
  company: SessionCompany;
}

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
  /**
   * The server cannot be reached: movement entry, transfer receipt and /sync work from the local store,
   * every other route says it needs a connection (D-046). Two ways in:
   * - at boot, when the refresh could not reach the server and the session came from this device's
   *   snapshot (no token is held then);
   * - M13-h, mid-session, when a request failed with NETWORK or a 502/503/504 while the browser said
   *   online and two pings about 3 s apart both found no server. The session, its token included, is
   *   kept, but no call uses that token: `authedFetch` reconnects first while this is set.
   * Cleared by the first refresh that succeeds (`reconnect()`). The one offline flag: OfflineProvider
   * reads it and keeps none of its own.
   */
  offline: boolean;
  notice: SignedOutNotice | null;
  signup: (input: SignupInput) => Promise<void>;
  login: (input: Omit<LoginInput, 'deviceId'>) => Promise<void>;
  /**
   * M14 (O1, D-110): the second step after `login` threw 401 MFA_REQUIRED. POST /auth/mfa/verify with the challenge
   * and a code or a recovery code. Nothing is adopted yet: the caller shows how many recovery codes are left (after a
   * recovery code) and then calls `finish`, which takes the session exactly as a password-only login does.
   */
  verifyMfa: (input: MfaVerifyInput) => Promise<MfaVerified>;
  /** `quiet` leaves no notice on the login page, whatever the server answers (D-212). */
  logout: (options?: { quiet?: boolean }) => Promise<void>;
  /**
   * apiFetch with the current token. Refreshes once on an expired token and
   * retries; signs out on SESSION_REPLACED and ACCOUNT_INACTIVE. With `expectUserId`, a session that
   * is (or after the refresh or reconnect turns out to be) another user's refuses the call with a
   * 401 USER_CHANGED before it is sent: one user's queued entries never go out under another's token.
   */
  authedFetch: <T>(path: string, init?: RequestInit, options?: FetchOptions) => Promise<T>;
  /**
   * Takes company settings the user just saved into the session, so the new timezone applies at once
   * rather than after the next refresh.
   */
  updateSessionCompany: (patch: Partial<Pick<SessionCompany, 'name' | 'timezone' | 'currency'>>) => void;
  /**
   * M8 Task 10: takes the login-shaped answer of POST /auth/change-password (a new token for this device,
   * the flag cleared) as the session. The refresh cookie was set by the same answer.
   */
  acceptSession: (next: Session) => void;
  /**
   * M13-h: pings the server (GET /api/health/live) and acts on the answer through the one offline flag.
   * Reachable while offline: `reconnect()`. Online with a session held, offline mode needs a second failed
   * ping PING_CONFIRM_MS later (Fix round 1, I1), and is called off when any API response or a newer
   * session arrives before or between the pings. Anything else changes nothing, so the state only moves
   * on real evidence (no flapping). Single flight; resolves to whether the server answered the last ping.
   */
  checkConnection: () => Promise<boolean>;
}

/** What a verified second step hands the sign-in screen (see `verifyMfa`). */
export interface MfaVerified {
  /** Present after a recovery code: how many are left. */
  recoveryCodesRemaining?: number;
  /** Takes the session (locale, snapshot, as login). */
  finish: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

/** Codes that will never succeed on retry: end the session straight away. */
function terminalNotice(error: unknown): SignedOutNotice | null {
  if (!(error instanceof ApiError)) return null;
  return error.code === ERROR_CODES.SESSION_REPLACED || error.code === ERROR_CODES.ACCOUNT_INACTIVE
    ? error.code
    : null;
}

/**
 * M8 Task 9: the server's gate for a user who must change a temporary password. Keyed on the code, never
 * on the 403 alone: a role the route does not admit is refused 403 FORBIDDEN first.
 */
const isPasswordGate = (error: unknown) => error instanceof ApiError && error.code === ERROR_CODES.PASSWORD_CHANGE_REQUIRED;

const isNetwork = (error: unknown) => error instanceof ApiError && error.code === NETWORK_ERROR;

const browserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/** A proxy (Caddy, Railway) answering for an API that is not there: the same doubt as NETWORK (Fix round 1). */
const isGateway = isGatewayError;

/** Fix round 1 (I1): offline mode mid-session needs a second failed ping this long after the first. */
export const PING_CONFIRM_MS = 3000;

/**
 * Fix round 1 (I1): after a mid-session entry into offline mode, how long to wait before each re-ping. The
 * last delay repeats until the server answers; the schedule starts again on the next entry.
 */
export const RECHECK_DELAYS_MS = [15_000, 30_000, 60_000, 5 * 60_000] as const;

/** Final review I4: the session generation and the API's answer count at one moment (a request's send). */
interface Evidence { generation: number; answered: number }

/** The server refused the session itself: what is stored for it on this device must go (B7). */
function isAuthRefusal(error: unknown): boolean {
  return terminalNotice(error) !== null || (error instanceof ApiError && error.code === ERROR_CODES.UNAUTHENTICATED);
}

/** Final review I2: an answer about the token or the session itself, which a newer session may have outdated. */
const isSessionRefusal = (error: unknown) => isAuthRefusal(error) || isPasswordGate(error);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Held in state only -- never localStorage, where any injected script could
  // read it. The httpOnly refresh cookie is what survives a reload.
  const [session, setSession] = useState<Session | null>(null);
  /**
   * Final review I2: the session a request goes out with, and a generation that moves, synchronously,
   * whenever another session is accepted (login, signup, boot or token refresh, reconnect, change-password)
   * or the session ends. A refusal that comes back after the generation moved was about the token the
   * request carried, not the session now held: see authedFetch.
   */
  const currentSession = useRef<Session | null>(null);
  const generation = useRef(0);
  /** Every replacement of the session goes through here; in-place edits (the flag, company settings) do not. */
  /** Final review Minor 4 (D-167): the user whose requests the recent request ids are. */
  const idsUser = useRef<string | null>(null);
  /** The Log out on this device that was the last one when this user's session began here. */
  const outBefore = useRef('');
  const acceptAs = useCallback((next: Session | null) => {
    if (next && next.user.id !== currentSession.current?.user.id) outBefore.current = lastLogOut();
    // The same object twice (two callers sharing one single-flight refresh) is one session, one generation.
    if (next !== currentSession.current) {
      currentSession.current = next;
      generation.current += 1;
    }
    // Final review Minor 4 (D-167): another user's session (a sign-in in another tab, adopted by a token refresh: the
    // USER_CHANGED case) must not quote this user's requests in a problem report. The same user's keeps them.
    if (next) {
      if (idsUser.current !== null && idsUser.current !== next.user.id) clearRecentRequestIds();
      idsUser.current = next.user.id;
    }
    setSession(next);
  }, []);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [offline, setOfflineState] = useState(false);
  // Read by authedFetch, which a page may hold from an earlier render: a callback captured while
  // offline must see the reconnect at once, not reconnect again with a stale flag.
  const offlineRef = useRef(false);
  /** Fix round 1 (I1): offline mode was entered mid-session by the pings, so it re-pings on a backoff. */
  const [recheck, setRecheck] = useState(false);
  const setOffline = useCallback((next: boolean) => {
    offlineRef.current = next;
    setOfflineState(next);
    if (!next) setRecheck(false);
  }, []);
  /** Moves whenever any API call through `authedFetch` gets an answer from the API itself (fix round 1). */
  const answered = useRef(0);
  const [notice, setNotice] = useState<SignedOutNotice | null>(null);
  // The alert total is one user's: drop it whenever the session ends or another user is adopted.
  const owner = ownerKey(session);
  useEffect(() => { clearKnown(); }, [owner]);

  // D-046: every session the server hands out (login, signup, boot or token refresh, reconnect) and
  // every settings change to it is snapshotted, token excluded. An offline session is not re-saved.
  useEffect(() => {
    if (session && !offline) void saveSnapshot(session, resolveDeviceId());
  }, [session, offline]);

  // Single flight: StrictMode's double mount, or several calls expiring at once,
  // share one /auth/refresh request instead of racing the rotating cookie.
  const inflight = useRef<Promise<Session> | null>(null);
  const refreshSession = useCallback((): Promise<Session> => {
    // A half-open connection must not hold every caller (the sync engine among them) forever: after
    // the timeout the refresh fails as NETWORK, which offline handling already expects.
    inflight.current ??= withTimeout(
      REQUEST_TIMEOUT_MS,
      (signal) => apiFetch<Session>('/auth/refresh', { method: 'POST', body: '{}', signal }),
    ).finally(() => {
      inflight.current = null;
    });
    return inflight.current;
  }, []);

  useEffect(() => {
    let active = true;
    refreshSession()
      .then(async (restored) => {
        // StrictMode's discarded first mount must not act: the second shares this same refresh.
        if (!active) return;
        if (await isLogoutPending()) {
          // A sign-out made offline: finish it now rather than restore the session it ended.
          // Done only when the server ended the session or refused it; a network or server error
          // leaves the cookie valid, so the next boot tries again.
          try {
            await apiFetch('/auth/logout', { method: 'POST' }, restored.accessToken);
            void setLogoutPending(false);
          } catch (error) {
            if (isAuthRefusal(error)) void setLogoutPending(false);
          }
          return;
        }
        // Deliberately not `adopt`: that calls setLocale, which could undo a
        // language toggle that failed to persist to the server.
        if (!active) return;
        acceptAs(restored);
        // B5 (T3-d): a user signed in before this shipped never passes through adopt.
        void requestPersistentStorage();
      })
      .catch(async (error: unknown) => {
        // Final review I3: a proxy's 502/503/504 is the API not being there, the same doubt as NETWORK (T5-b).
        if (isNetwork(error) || isGateway(error)) {
          // D-046 cold start offline: this device's snapshot, if there is one, opens offline mode.
          // Not while a sign-out made offline is unfinished: that user asked to leave.
          const [snapshot, deviceId, leaving] = await Promise.all([readSnapshot(), resolveDeviceId(), isLogoutPending()]);
          if (active && !leaving && snapshot && snapshot.deviceId === deviceId) {
            acceptAs({ accessToken: '', user: snapshot.user, company: snapshot.company });
            setOffline(true);
            // With the browser online (the API down, or a captive network), no `online` event will come to end it:
            // the re-ping backoff does, as after a mid-session entry.
            if (browserOnline()) setRecheck(true);
          }
          return;
        }
        if (isAuthRefusal(error)) {
          // No session on the server: nothing stored for one stays, nor an offline sign-out to finish.
          void clearSessionData();
          void setLogoutPending(false);
        }
        const why = terminalNotice(error);
        if (active && why) setNotice(why);
        // Anything else (no cookie, expired, a server error): stay signed out.
      })
      .finally(() => { if (active) setRestoring(false); });
    return () => { active = false; };
  }, [refreshSession, setOffline, acceptAs]);

  /** A gated answer from any call: the session learns it must change the password (RequireAuth then redirects). */
  const flagPasswordChange = useCallback(() => {
    setSession((current) => (current && !current.user.mustChangePassword
      ? { ...current, user: { ...current.user, mustChangePassword: true } }
      : current));
  }, []);

  /** B7: a replaced, inactive or expired session clears the snapshot and reference, keeping the outbox. */
  const endSession = useCallback((why: SignedOutNotice) => {
    acceptAs(null);
    setOffline(false);
    setNotice(why);
    void clearSessionData();
  }, [setOffline, acceptAs]);

  /**
   * Leaves offline mode by refreshing. NETWORK (or a server error) keeps offline mode; a refused
   * session ends it and shows the login page, the outbox kept (D-046).
   */
  const reconnect = useCallback(async (): Promise<Session> => {
    const before = generation.current;
    try {
      const fresh = await refreshSession();
      // Final review I2: a session accepted (or ended) while the refresh was out is newer than its answer.
      if (generation.current !== before) {
        if (currentSession.current) return currentSession.current;
        throw new ApiError(ERROR_CODES.UNAUTHENTICATED, 401);
      }
      acceptAs(fresh);
      setOffline(false);
      return fresh;
    } catch (error) {
      if (generation.current === before && isAuthRefusal(error)) endSession(terminalNotice(error) ?? ERROR_CODES.UNAUTHENTICATED);
      throw error;
    }
  }, [refreshSession, endSession, setOffline, acceptAs]);

  const checking = useRef<Promise<boolean> | null>(null);
  /** The session generation and the answer count the pings are weighed against: the newest evidence of a failure. */
  const askedAt = useRef<Evidence>({ generation: 0, answered: 0 });
  const checkConnection = useCallback((sentAt?: Evidence): Promise<boolean> => {
    // Final review I4: a failure is as new as the moment its request was SENT, not the moment it came back. A
    // failure sent after an answer is newer than that answer, so the check it joins must not be called off by it
    // (the MovementEntry case of T5-c). A failure sent before an answer is older, so it must not move the baseline
    // past that answer and revive a check the answer called off. A caller with no request (the tick, Try again,
    // coming back to the app) asks now. The baseline only ever moves forward: the newest evidence among the joiners.
    const at = sentAt ?? { generation: generation.current, answered: answered.current };
    askedAt.current = checking.current
      ? {
        generation: Math.max(askedAt.current.generation, at.generation),
        answered: Math.max(askedAt.current.answered, at.answered),
      }
      : at;
    checking.current ??= (async () => {
      // Newer evidence than the latest failure: a session accepted or ended (login, logout, token refresh,
      // reconnect), or an answer from the API to any other call.
      const overtaken = () => generation.current !== askedAt.current.generation || answered.current !== askedAt.current.answered;
      let reachable = await pingServer();
      if (!reachable && !offlineRef.current) {
        // One failed ping is a blip, not an outage (I1): ask again a little later before leaving the screen.
        await new Promise((resolve) => { setTimeout(resolve, PING_CONFIRM_MS); });
        if (overtaken() || offlineRef.current) return true;
        reachable = await pingServer();
      }
      // Read again after the pings: a reconnect (the sync engine's, an `online` event's) may have landed meanwhile.
      if (reachable) {
        if (offlineRef.current) await reconnect().catch(() => undefined);
      } else if (!offlineRef.current && currentSession.current && !overtaken()) {
        // The session is kept (and its snapshot): offline mode works from the store until a ping or a
        // reconnect finds the server again.
        setOffline(true);
        setRecheck(true);
      }
      return reachable;
    })().finally(() => { checking.current = null; });
    return checking.current;
  }, [reconnect, setOffline]);

  // Fix round 1 (I1): out of a mid-session offline mode on its own, soon after the server is back, even with the
  // browser never firing `online` and nothing queued: re-ping at 15 s, 30 s, 60 s, then every 5 minutes.
  useEffect(() => {
    if (!offline || !recheck) return undefined;
    let step = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const schedule = () => {
      const delay = RECHECK_DELAYS_MS[Math.min(step, RECHECK_DELAYS_MS.length - 1)]!;
      step += 1;
      timer = setTimeout(() => {
        void checkConnection().finally(() => { if (active && offlineRef.current) schedule(); });
      }, delay);
    };
    schedule();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [offline, recheck, checkConnection]);

  useEffect(() => {
    if (!offline) return undefined;
    const onOnline = () => { reconnect().catch(() => undefined); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [offline, reconnect]);

  const adopt = useCallback(async (next: Session) => {
    setNotice(null);
    acceptAs(next);
    setOffline(false);
    // A new sign-in replaced the cookie an offline sign-out left behind: nothing is left to finish.
    void setLogoutPending(false);
    // The sign-in has succeeded: a language chunk that fails to load keeps the current language, never an error.
    await setLocale(next.user.locale).catch(() => undefined);
    // B5: once per device, on the first sign-in; the answer is kept for the sync page.
    void requestPersistentStorage();
  }, [setOffline, acceptAs]);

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
      const body = JSON.stringify({ ...input, deviceId: await resolveDeviceId() });
      await adopt(await apiFetch<Session>('/auth/login', { method: 'POST', body }));
    } finally {
      setLoading(false);
    }
  }, [adopt]);

  const verifyMfa = useCallback(async (input: MfaVerifyInput): Promise<MfaVerified> => {
    setLoading(true);
    try {
      const { recoveryCodesRemaining, ...next } = await apiFetch<MfaVerifyResult<Session>>(
        '/auth/mfa/verify', { method: 'POST', body: JSON.stringify(input) },
      );
      return { recoveryCodesRemaining, finish: () => adopt(next) };
    } finally {
      setLoading(false);
    }
  }, [adopt]);

  const authedFetch = useCallback(
    async <T,>(path: string, init: RequestInit = {}, options: FetchOptions = {}): Promise<T> => {
      const { expectUserId } = options;
      const refuseOtherUser = (userId: string | undefined) => {
        if (expectUserId !== undefined && userId !== expectUserId) throw new ApiError(USER_CHANGED, 401);
      };
      /** Final review I4: the evidence when the last attempt of this call went out (the first, a retry or a replay). */
      let sentAt: Evidence = { generation: generation.current, answered: answered.current };
      const send = (token: string | undefined) => {
        sentAt = { generation: generation.current, answered: answered.current };
        return apiFetch<T>(path, init, token);
      };

      /**
       * Final review I2: `sent` is the generation a request went out under. A session refusal
       * (SESSION_REPLACED, ACCOUNT_INACTIVE, UNAUTHENTICATED, PASSWORD_CHANGE_REQUIRED) that comes back after
       * the generation moved judged the token the request carried, which is no longer the one held: the
       * classic case is a call in flight while change-password commits. Acting on it would sign out, or
       * re-flag, the session just accepted. So nothing is ended, flagged or refreshed: the call is replayed
       * ONCE with the session now held when it is the same user's (each of these refusals is decided before
       * the server does any work, so a replay never doubles a write), and that replay is judged normally.
       * Otherwise the refusal is rethrown untouched. Returns null when the refusal is current.
       */
      const supersede = (
        error: unknown, sent: number, sentFor: string | undefined, replayed: boolean, anyError = false,
      ): Promise<T> | null => {
        if ((!anyError && !isSessionRefusal(error)) || generation.current === sent) return null;
        const now = currentSession.current;
        if (replayed || !now || now.user.id !== sentFor) throw error;
        return run(true);
      };

      const run = async (replayed: boolean): Promise<T> => {
        if (offlineRef.current) {
          // No token is held offline: the call first tries to get one. While there is still no
          // connection this throws NETWORK, which callers already treat as "no connection".
          const fresh = await reconnect();
          refuseOtherUser(fresh.user.id);
          const sent = generation.current;
          try {
            return await send(fresh.accessToken);
          } catch (error) {
            const replay = supersede(error, sent, fresh.user.id, replayed);
            if (replay) return replay;
            const why = terminalNotice(error);
            if (why) endSession(why);
            if (isPasswordGate(error)) flagPasswordChange();
            throw error;
          }
        }
        // The session held now, not the one of the render that created this callback: a refusal is
        // judged against the generation of the token actually sent.
        const sentWith = currentSession.current;
        const sent = generation.current;
        refuseOtherUser(sentWith?.user.id);
        try {
          return await send(sentWith?.accessToken);
        } catch (error) {
          const replay = supersede(error, sent, sentWith?.user.id, replayed);
          if (replay) return replay;
          const terminal = terminalNotice(error);
          if (terminal) {
            // Signing in elsewhere (or being deactivated) is an expected outcome,
            // not a failure: end the session and let Login explain it.
            endSession(terminal);
            throw error;
          }
          if (isPasswordGate(error)) flagPasswordChange();
          // Only an expired token is refreshed: a 401 WRONG_CURRENT_PASSWORD (change-password) is the form's answer.
          if (!(error instanceof ApiError) || error.code !== ERROR_CODES.UNAUTHENTICATED) throw error;

          // Access tokens last 15 minutes, so this is the normal case on a long
          // shift: refresh once and replay the call.
          let fresh: Session;
          try {
            fresh = await refreshSession();
          } catch (refreshError) {
            // The signal dropped between the two calls: the session may well be fine, so keep it
            // (and its snapshot) and report the missing connection. Final review M2: a proxy's 502/503/504 is the
            // same doubt, never a refusal: thrown on, it reaches the pings below like a NETWORK failure.
            if (isNetwork(refreshError) || isGateway(refreshError)) throw refreshError;
            // A newer session was accepted (or the session ended) while the refresh was out: whatever the
            // refresh answered, it is not about the session now held, so nothing is ended here.
            const later = supersede(refreshError, sent, sentWith?.user.id, replayed, true);
            if (later) return later;
            endSession(terminalNotice(refreshError) ?? ERROR_CODES.UNAUTHENTICATED);
            throw error;
          }
          // The same race on success: a refresh answered after a newer session was accepted may carry the old
          // sessionVersion. It must not overwrite that session; the call goes again with the one held.
          if (generation.current !== sent) {
            const replay = supersede(error, sent, sentWith?.user.id, replayed, true);
            if (replay) return replay;
          }
          acceptAs(fresh);
          // The refresh cookie may now be another user's (a sign-in in another tab): never replay a
          // call made for one user with another's token.
          refuseOtherUser(fresh.user.id);
          const retried = generation.current;
          try {
            return await send(fresh.accessToken);
          } catch (retryError) {
            const replay = supersede(retryError, retried, fresh.user.id, replayed);
            if (replay) return replay;
            const why = terminalNotice(retryError);
            if (why) endSession(why);
            if (isPasswordGate(retryError)) flagPasswordChange();
            throw retryError;
          }
        }
      };
      return run(false).then((result) => {
        answered.current += 1;
        return result;
      }, (error: unknown) => {
        // M13-h: no answer (or a proxy's 502/503/504) while the browser says online. Is it the server, or this
        // request? The pings decide. Any other answer came from the API itself: it is there.
        if ((isNetwork(error) || isGateway(error)) && !offlineRef.current && browserOnline()) void checkConnection(sentAt);
        else if (error instanceof ApiError && error.status > 0 && error.code !== USER_CHANGED) answered.current += 1;
        throw error;
      });
    },
    [reconnect, refreshSession, endSession, flagPasswordChange, acceptAs, checkConnection],
  );

  const logout = useCallback(async ({ quiet = false }: { quiet?: boolean } = {}) => {
    const userId = currentSession.current?.user.id;
    /** This session had ended already: another one of the user replaced it, perhaps in a window here, which keeps its counts. */
    let replaced = false;
    try {
      // Through authedFetch so an expired token is refreshed first: the server
      // clears the refresh cookie on logout, and a failed call would leave it
      // valid and the next reload would sign the user straight back in.
      await authedFetch('/auth/logout', { method: 'POST' });
    } catch (error) {
      // Whatever the server says, this device is done with the session. Unless the server refused
      // the session itself, the cookie may still be valid (no connection, a server error): the next
      // online boot signs it out instead of restoring it.
      if (!isAuthRefusal(error)) void setLogoutPending(true);
      replaced = error instanceof ApiError && error.code === ERROR_CODES.SESSION_REPLACED;
    } finally {
      acceptAs(null);
      setOffline(false);
      // D-246: asked about (SignOutButton). A session that ends by itself leaves them for its user's next one.
      if (userId && !replaced) {
        keptCounts.drop(userId);
        tellLogOut(userId);
      }
      // D-046: the snapshot and reference cache go, the outbox stays (the warning is SignOutButton's).
      void clearSessionData();
      // M18 T10 review M1 (D-167): the next user's problem report must not quote this user's requests.
      clearRecentRequestIds();
      // A deliberate logout needs no "please log in" notice; a replaced session still does, unless the caller
      // knows why it was replaced: a password link for this same user did it, not another device (D-212).
      setNotice((current) => (quiet || current === ERROR_CODES.UNAUTHENTICATED ? null : current));
    }
  }, [authedFetch, setOffline, acceptAs]);

  // D-246: logged out in another tab. That one has cleared the device, for whoever may have signed in since: here only what
  // this tab holds goes. Looked at on the way back to it too, for a tab the phone had put to sleep.
  useEffect(() => {
    const check = () => {
      const userId = currentSession.current?.user.id;
      const last = lastLogOut();
      if (!userId || last === outBefore.current || !last.startsWith(`${userId}.`)) return;
      acceptAs(null);
      setOffline(false);
      setNotice(null);
      clearSearchMemo();
      clearRecentRequestIds();
    };
    window.addEventListener('storage', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('storage', check);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [acceptAs, setOffline]);

  const updateSessionCompany = useCallback((patch: Partial<Pick<SessionCompany, 'name' | 'timezone' | 'currency'>>) => {
    setSession((current) => (current ? { ...current, company: { ...current.company, ...patch } } : current));
  }, []);

  const acceptSession = useCallback((next: Session) => {
    setNotice(null);
    acceptAs(next);
    setOffline(false);
  }, [setOffline, acceptAs]);

  const value = useMemo<AuthValue>(
    () => ({
      session, loading, restoring, offline, notice, signup, login, verifyMfa, logout, authedFetch, updateSessionCompany, acceptSession,
      checkConnection,
    }),
    [
      session, loading, restoring, offline, notice, signup, login, verifyMfa, logout, authedFetch, updateSessionCompany, acceptSession,
      checkConnection,
    ],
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

/**
 * The company's currency label (a label only: nothing is converted). A session, snapshot or cached
 * reference from before the setting existed carries none: it reads as KES.
 */
export function useCompanyCurrency(): CurrencyValue {
  return useAuth().session?.company.currency ?? DEFAULT_CURRENCY;
}
