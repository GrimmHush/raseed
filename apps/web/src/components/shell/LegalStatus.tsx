import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Role, type LegalStatus } from '@raseed/shared';
import { legalStatusQuery, postTermsBanner } from '../../api/legal';
import { useAuth } from '../../auth/AuthProvider';

interface LegalStatusValue {
  status: LegalStatus | null;
  /** Reads `GET /legal/status` again (after a cancel or an undo on Billing). */
  reload: () => Promise<void>;
  /**
   * M17c Task 3 (T3, C6): the terms banner of `status.current` is on screen. Posts `POST /legal/banner-seen` at most once
   * per user and version per page load (the shell remounts on every route; the record is per page load, not per render).
   */
  noteBannerSeen: () => void;
  /** M17c Task 3: hides the terms banner at once and posts `POST /legal/banner-dismiss` (stored per user and version). */
  dismissBanner: () => void;
  /**
   * M22 T15: the first status read for this manager has settled (it can mount TermsNotice). True for every other role,
   * offline, with no user, and without a provider.
   */
  settled: boolean;
}

const LegalStatusContext = createContext<LegalStatusValue>({
  status: null,
  reload: async () => undefined,
  noteBannerSeen: () => undefined,
  dismissBanner: () => undefined,
  settled: true,
});

/** `user|version` pairs whose banner impression this page load already posted. Module scope: one page load. */
const seenThisLoad = new Set<string>();

/** For tests: a fresh page load. */
export function resetBannerSeenForTests(): void {
  seenThisLoad.clear();
}

/**
 * M17 (O2): the company's terms status, read once per signed-in manager here in TenantApp, not in AppShell: the shell
 * remounts on every route, and a read made afresh on each mount would pop the banner in on every navigation (the
 * HomeProjectProvider pattern). Held with the user it was read for, so another session never sees it. Only MANAGEMENT
 * reads it, and not offline; a failed read is "nothing to show".
 */
export function LegalStatusProvider({ children }: { children: ReactNode }) {
  const { session, offline, authedFetch } = useAuth();
  const userId = session?.user.id ?? null;
  const isManager = session?.user.role === Role.MANAGEMENT;
  const [held, setHeld] = useState<{ userId: string; status: LegalStatus | null } | null>(null);

  // T7a: a read that resolves after the session became another user, another role, or went offline must not be stored
  // (it would clobber that session's own). A generation counts every change of user, role or online state, so a read
  // that lands after a round trip (offline and back) is still stale; it is compared when the read starts and lands.
  const sessionKey = `${userId ?? ''}|${isManager}|${offline}`;
  const keyRef = useRef(sessionKey);
  const generation = useRef(0);
  if (keyRef.current !== sessionKey) { keyRef.current = sessionKey; generation.current += 1; }

  // Fix round 1 (M4): the banners this provider dismissed (`user|version`). A re-read that lands before the dismissal's
  // POST did (a cancel on Billing reloads the status) keeps the banner hidden.
  const dismissedHere = useRef(new Set<string>());

  const reload = useCallback(async () => {
    if (!userId) return;
    const started = generation.current;
    let status: LegalStatus | null = null;
    try {
      status = await legalStatusQuery(authedFetch);
    } catch {
      // The banner is a courtesy; the server still decides.
    }
    if (status?.current && dismissedHere.current.has(`${userId}|${status.current}`)) status = { ...status, dismissed: true };
    if (generation.current !== started) return;
    setHeld({ userId, status });
  }, [userId, authedFetch]);

  useEffect(() => {
    if (!userId || !isManager || offline) { setHeld(null); return; }
    void reload();
    // One read per signed-in manager: authedFetch changes with the session and must not re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, isManager, offline]);

  const status = held && held.userId === userId && isManager && !offline ? held.status : null;
  const current = status?.current ?? null;
  const settled = !userId || !isManager || offline || held?.userId === userId;

  const noteBannerSeen = useCallback(() => {
    if (!userId || current === null) return;
    const key = `${userId}|${current}`;
    if (seenThisLoad.has(key)) return;
    seenThisLoad.add(key);
    // An impression is a record, not a feature: a failure is not retried and never shown.
    postTermsBanner(authedFetch, 'seen').catch(() => undefined);
  }, [userId, current, authedFetch]);

  const dismissBanner = useCallback(() => {
    if (!userId || current === null) return;
    dismissedHere.current.add(`${userId}|${current}`);
    // Hidden at once, for this user and version only (T7a: a held status of another user or version is left alone).
    setHeld((prev) =>
      prev && prev.userId === userId && prev.status?.current === current ? { userId, status: { ...prev.status, dismissed: true } } : prev,
    );
    // A failed post leaves it dismissed for this page load; the next load asks the server again.
    postTermsBanner(authedFetch, 'dismiss').catch(() => undefined);
  }, [userId, current, authedFetch]);

  const value = useMemo(
    () => ({ status, reload, noteBannerSeen, dismissBanner, settled }),
    [status, reload, noteBannerSeen, dismissBanner, settled],
  );
  return <LegalStatusContext.Provider value={value}>{children}</LegalStatusContext.Provider>;
}

export function useLegalStatus(): LegalStatusValue {
  return useContext(LegalStatusContext);
}
