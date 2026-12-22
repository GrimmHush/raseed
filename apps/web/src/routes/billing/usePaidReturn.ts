import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SubscriptionStatus, type BillingSummary } from '@raseed/shared';
import { useApi } from '../../api/queries';
import { POLL_INTERVAL_MS, POLL_MAX_TICKS } from './polling';

type PaidPhase = 'idle' | 'confirming' | 'confirmed' | 'timeout' | 'received';

/** Paid up: a card subscription in good standing and an ACTIVE company. */
export function isSettled({ paddle, subscription }: BillingSummary): boolean {
  const card = paddle?.subscription?.status;
  return (card === 'active' || card === 'trialing') && subscription.status === SubscriptionStatus.ACTIVE;
}

/**
 * Back from the checkout page (`?paid=1`). Access comes from Paddle's webhook, never from this address, so the summary
 * is read until it says so. Settled on arrival, it was a card change or the webhook was quicker: nothing to wait for.
 */
export function usePaidReturn(summary: BillingSummary, onSummary: (summary: BillingSummary) => void, onConfirmed: () => Promise<void>): PaidPhase {
  const api = useApi();
  const [params, setParams] = useSearchParams();
  const paid = params.has('paid');
  const [phase, setPhase] = useState<PaidPhase>(() => (!paid ? 'idle' : isSettled(summary) ? 'received' : 'confirming'));
  const handlers = useRef({ onSummary, onConfirmed });
  useEffect(() => { handlers.current = { onSummary, onConfirmed }; });

  // Dropped, so a reload does not ask again.
  useEffect(() => {
    if (!paid) return;
    setParams((current) => new URLSearchParams([...current].filter(([key]) => key !== 'paid')), { replace: true });
  }, [paid, setParams]);

  useEffect(() => {
    if (phase !== 'confirming') return undefined;
    let ticks = 0;
    let done = false;
    let inFlight = false;
    const finish = (next: PaidPhase) => {
      done = true;
      clearInterval(timer);
      setPhase(next);
    };
    const check = async () => {
      try {
        const latest = await api.billingSummary();
        if (done) return;
        handlers.current.onSummary(latest);
        if (isSettled(latest)) {
          finish('confirmed');
          await handlers.current.onConfirmed();
        }
      } catch {
        // A failed read is retried on the next tick until the time is up.
      }
    };
    const timer = setInterval(() => {
      ticks += 1;
      if (ticks > POLL_MAX_TICKS) finish('timeout');
      if (done || inFlight) return;
      inFlight = true;
      void check().finally(() => { inFlight = false; });
    }, POLL_INTERVAL_MS);
    return () => { done = true; clearInterval(timer); };
  }, [phase, api]);

  return phase;
}
