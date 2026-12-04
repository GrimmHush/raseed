import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MeSubscription } from '@raseed/shared';
import { onSubscriptionReadOnly } from '../api/client';
import { readReference } from '../offline/reference';
import { useAuth } from './AuthProvider';
import { SubscriptionContext, type SubscriptionValue } from './useSubscription';

interface MeAnswer {
  company?: { timezone?: string; subscription?: MeSubscription | null };
}

/**
 * Holds the company's subscription for the signed-in user (D-054). It reads GET /me when a session is
 * had online and again whenever any API call is answered SUBSCRIPTION_READ_ONLY. In offline mode there is
 * no /me: `writable` comes from the cached reference snapshot, and a snapshot cached before M6 has none,
 * which counts as writable (the server refuses the entry on sync anyway).
 */
export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { session, offline, authedFetch } = useAuth();
  const userId = session?.user.id ?? null;
  const [subscription, setSubscription] = useState<MeSubscription | null>(null);
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const [offlineWritable, setOfflineWritable] = useState(true);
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
    } catch {
      // A failed read keeps what is known: a blip must not unlock or lock the screens.
    }
  }, [userId, offline]);

  useEffect(() => {
    if (!userId) {
      live.current += 1;
      setSubscription(null);
      setTimeZone(null);
      return;
    }
    void refetch();
  }, [userId, offline, refetch]);

  useEffect(() => onSubscriptionReadOnly(() => { void refetch(); }), [refetch]);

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

  // M6-j: the print stylesheet hides the screen's content while the company may not write (index.css).
  useEffect(() => {
    document.documentElement.toggleAttribute('data-readonly', !writable);
    return () => document.documentElement.removeAttribute('data-readonly');
  }, [writable]);
  const value = useMemo<SubscriptionValue>(
    () => ({ subscription, timeZone, writable, refetch }),
    [subscription, timeZone, writable, refetch],
  );
  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}
