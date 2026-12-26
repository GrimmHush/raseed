import { useState } from 'react';
import type { BillingIntervalValue, BillingPlan, PaddleChangeInput, PaddlePreview } from '@raseed/shared';
import { useApi } from '../../api/queries';
import type { Act } from './useBillingAct';

/** One way to make the change, with what it costs. */
export interface ChangeOption {
  change: PaddleChangeInput;
  preview: PaddlePreview;
}

/** What a change of plan leads to: the plan, and the extras that go with it from the next payment (D-231). */
export interface PlanStep {
  plan: BillingPlan;
  interval: BillingIntervalValue;
  extraSeats: number;
  /** The extra projects there are. */
  extraProjects: number;
  /** How many of them are still needed to have as many projects as before. */
  needed: number;
}

/** What the user is asked to confirm: one option, or a choice of when it starts (D-229). */
export interface PendingChange {
  title: string;
  options: ChangeOption[];
  step?: PlanStep;
  /** The same options with every extra project kept, when the plan covers some of them. */
  keeping?: ChangeOption[];
}

/** What was just done: something charged, something that waits for the next payment, or that taken back. */
export type DoneChange = 'paid' | 'free' | 'later' | 'kept';

/** Preview, confirm, charge: nothing is bought before the user has seen today's charge. */
export function useCardPurchases(act: Act, { refresh }: { refresh: () => Promise<void> }) {
  const api = useApi();
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [done, setDone] = useState<DoneChange | null>(null);

  const open = (next: PendingChange | null) => {
    setDone(null);
    setPending(next);
  };

  /** Asks what each of `changes` would cost, then for one of them to be confirmed. */
  const preview = (title: string, changes: PaddleChangeInput[], step?: PlanStep) => {
    open(null);
    return act(async () => {
      const priced = (all: PaddleChangeInput[]) => Promise.all(all.map(async (change) => ({ change, preview: await api.paddlePreviewChange(change) })));
      const [options, keeping] = await Promise.all([
        priced(changes),
        step && step.needed < step.extraProjects ? priced(changes.map((change) => ({ ...change, extraProjects: step.extraProjects }) as PaddleChangeInput)) : undefined,
      ]);
      setPending({ title, options, step, keeping });
    }, 'paddle');
  };

  const make = async (change: PaddleChangeInput, charges: boolean, result: DoneChange) => {
    const succeeded = await act(async () => { await api.paddleChange(change); }, charges ? 'change' : 'later');
    // Closed on a failure too: after an unknown result, a button left here would invite a second charge.
    setPending(null);
    if (succeeded) setDone(result);
    // Outside `act`: a failed read must not look like a failed payment. After a failure too: what waits may have been written.
    await refresh();
  };

  const confirm = ({ change, preview: shown }: ChangeOption) =>
    make({ ...change, nextBilledAt: shown.nextBilledAt }, !shown.atRenewal, shown.atRenewal ? 'later' : shown.totalMinor > 0 ? 'paid' : 'free');

  /** Takes back everything that waits for the next payment. */
  const undo = () => {
    open(null);
    return make({ kind: 'KEEP' }, false, 'kept');
  };

  return { pending, done, preview, dismiss: () => open(null), confirm, undo };
}
