import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MeSubscription, TrialVerification } from '@raseed/shared';
import { onSubscriptionReadOnly } from '../api/client';
import { readReference } from '../offline/reference';
import { SYNC_INTERVAL_MS } from '../offline/sync';
import { useAuth } from './AuthProvider';
import { SubscriptionContext, type SubscriptionValue } from './useSubscription';

interface MeAnswer {
  trialVerification?: TrialVerification;
  /** M14 (D-110). Absent from an older server: read as unknown. */
  mfaEnrolled?: boolean;
  /** M26. Absent from an older server. */
  maintenance?: { startsAt?: unknown; endsAt?: unknown } | null;
  company?: { timezone?: string; subscription?: MeSubscription | null };
}

/**
 * M5 (final M6 review): /me is also re-read on this cadence while the tab is visible. It is the sync
 * engine's 5-minute tick, kept as a separate timer because the sync engine runs only for the offline-capable
 * roles, and a subscription can lapse (or be paid on another device) for every role.
 */
export const SUBSCRIPTION_REFRESH_MS = SYNC_INTERVAL_MS;

/**
 * Holds the company's subscription for the signed-in user (D-054). It reads GET /me when a session is
 * had online, again whenever any API call is answered SUBSCRIPTION_READ_ONLY, and (M5) when the tab becomes
 * visible, when the browser comes back online, and every `SUBSCRIPTION_REFRESH_MS` while visible, so a
 * subscription that lapsed or was paid elsewhere shows without a reload. In offline mode there is
 * no /me: `writable` comes from the cached reference snapshot, and a snapshot cached before M6 has none,
 * which counts as writable (the server refuses the entry on sync anyway).
 */
export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { session, offline, authedFetch } = useAuth();
  const userId = session?.user.id ?? null;
  const [subscription, setSubscription] = useState<MeSubscription | null>(null);
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [trialVerification, setTrialVerification] = useState<TrialVerification>(null);
  const [mfaEnrolled, setMfaEnrolled] = useState<boolean | null>(null);
  const [maintenance, setMaintenance] = useState<{ startsAt: string; endsAt: string } | null>(null);
  const [offlineWritable, setOfflineWritable] = useState(true);
  // M22 T15: the user whose /me read has settled (answered or failed) at least once. Derived below, so the first render
  // with a new user is already unsettled.
  const [settledFor, setSettledFor] = useState<string | null>(null);
  // authedFetch changes with every token refresh; the reads below must not restart on it.
  const fetchRef = useRef(authedFetch);
  fetchRef.current = authedFetch;
  const live = useRef(0);

  const refetch = useCallback(async () => {
    if (!userId || offline) return;
    const mine = ++live.current;
    try {
      const me = await fetchRef.current<MeAnswer>('/me', {}, { expectUserId: userId });
      if (mine !== live.current) return;
      setSubscription(me?.company?.subscription ?? null);
      setTimeZone(me?.company?.timezone ?? null);
      setTrialVerification(me?.trialVerification ?? null);
      setMfaEnrolled(typeof me?.mfaEnrolled === 'boolean' ? me.mfaEnrolled : null);
      const { startsAt, endsAt } = me?.maintenance ?? {};
      setMaintenance(typeof startsAt === 'string' && typeof endsAt === 'string' ? { startsAt, endsAt } : null);
    } catch {
      // A failed read keeps what is known: a blip must not unlock or lock the screens.
    } finally {
      // Answered or failed, the latest read has settled (a superseded one leaves it to the newer read).
      if (mine === live.current) setSettledFor(userId);
    }
  }, [userId, offline]);

  useEffect(() => {
    if (!userId) {
      live.current += 1;
      setSubscription(null);
      setTimeZone(null);
      setTrialVerification(null);
      setMfaEnrolled(null);
      setMaintenance(null);
      return;
    }
    void refetch();
  }, [userId, offline, refetch]);

  useEffect(() => onSubscriptionReadOnly(() => { void refetch(); }), [refetch]);

  // M5: coming back to the app, or back online, or a long visible stretch, may each have crossed a boundary.
  useEffect(() => {
    if (!userId || offline) return undefined;
    const visible = () => document.visibilityState !== 'hidden';
    const onVisibility = () => { if (visible()) void refetch(); };
    const onOnline = () => { void refetch(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    const timer = setInterval(() => { if (visible()) void refetch(); }, SUBSCRIPTION_REFRESH_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      clearInterval(timer);
    };
  }, [userId, offline, refetch]);

  useEffect(() => {
    if (!offline || !userId) {
      setOfflineWritable(true);
      return undefined;
    }
    let active = true;
    void readReference(userId).then((cached) => {
      if (active) setOfflineWritable(cached?.data.writable !== false);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [offline, userId]);

  const writable = offline ? offlineWritable : subscription?.writable !== false;
  const meSettled = !userId || offline || settledFor === userId;

  // M6-j: the print stylesheet hides the screen's content while the company may not write (index.css).
  useEffect(() => {
    document.documentElement.toggleAttribute('data-readonly', !writable);
    return () => document.documentElement.removeAttribute('data-readonly');
  }, [writable]);
  const value = useMemo<SubscriptionValue>(
    () => ({ subscription, timeZone, trialVerification, mfaEnrolled, maintenance, writable, meSettled, refetch }),
    [subscription, timeZone, trialVerification, mfaEnrolled, maintenance, writable, meSettled, refetch],
  );
  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}
