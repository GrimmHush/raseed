import { useState } from 'react';
import type { BillingPlan, PaddleChangeInput, PaddlePreview } from '@raseed/shared';
import { useApi } from '../../api/queries';
import type { Act } from './useBillingAct';

/** What the user is asked to confirm. A smaller plan charges nothing, so it has no preview. */
export type PendingChange =
  | { kind: 'purchase'; title: string; change: PaddleChangeInput; preview: PaddlePreview }
  | { kind: 'downgrade'; planId: BillingPlan['id'] };

/** What was just done: a purchase with its charge, or a smaller plan. */
export type DoneChange = { kind: 'purchase'; change: PaddleChangeInput; preview: PaddlePreview } | { kind: 'downgrade' };

/** Preview, confirm, charge: nothing is bought before the user has seen today's charge. */
export function useCardPurchases(act: Act, { choosePlan, refresh }: {
  choosePlan: (planId: BillingPlan['id']) => Promise<boolean>;
  refresh: () => Promise<void>;
}) {
  const api = useApi();
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [done, setDone] = useState<DoneChange | null>(null);

  const open = (next: PendingChange | null) => {
    setDone(null);
    setPending(next);
  };

  const preview = (title: string, change: PaddleChangeInput) => {
    open(null);
    return act(async () => {
      const answer = await api.paddlePreviewChange(change);
      setPending({ kind: 'purchase', title, change, preview: answer });
    }, 'paddle');
  };

  const confirm = async () => {
    if (!pending) return;
    const succeeded = pending.kind === 'purchase'
      ? await act(async () => { await api.paddleChange({ ...pending.change, nextBilledAt: pending.preview.nextBilledAt }); }, 'change')
      : await choosePlan(pending.planId);
    // Closed on a failure too: after an unknown result, a button left here would invite a second charge.
    setPending(null);
    if (!succeeded) return;
    setDone(pending.kind === 'purchase' ? { kind: 'purchase', change: pending.change, preview: pending.preview } : { kind: 'downgrade' });
    // Outside `act`: a failed read must not look like a failed payment.
    if (pending.kind === 'purchase') await refresh();
  };

  return { pending, done, preview, askDowngrade: (planId: BillingPlan['id']) => open({ kind: 'downgrade', planId }), dismiss: () => open(null), confirm };
}
