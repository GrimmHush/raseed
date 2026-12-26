import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, formatInt, type BillingPlan, type BillingSummary, type LocaleValue } from '@raseed/shared';
import { isolateName, isolateValues } from '../../components/isolateName';
import { Button } from '../../components/ui/Button';
import type { NextPurchase } from './ChangePlanCard';
import { periodPrice, useMoney } from './money';

/** What starts with the next payment, what it then costs, and the way back (D-229). */
export function NextChanges({ summary, next, plan, date, busy, onUndo }: {
  summary: BillingSummary;
  next: NextPurchase;
  /** The plan the next payment is for. */
  plan: BillingPlan;
  date: ReactNode;
  busy: boolean;
  /** Absent while nothing can be changed. */
  onUndo?: () => void;
}) {
  const { t, i18n } = useTranslation('billing');
  const { usd } = useMoney();
  const n = (value: number) => formatInt(value, i18n.language as LocaleValue);
  const { planId, interval, extraProjects } = summary.subscription;
  const annual = next.interval === BillingInterval.ANNUAL;
  const lines: { key: string; text: ReactNode }[] = [
    ...(next.planId !== planId ? [{ key: 'plan', text: t('billing:next.plan', { plan: t(`billing:plans.${next.planId}`) }) }] : []),
    ...(next.interval !== interval ? [{ key: 'interval', text: t(`billing:next.interval_${next.interval}`) }] : []),
    ...(next.extraProjects !== extraProjects ? [{ key: 'projects', text: t('billing:next.projects', { n: n(next.extraProjects) }) }] : []),
    ...next.seats.map((seat) => ({ key: seat.projectId, text: isolateName(t, 'billing:next.seats', seat.name, { n: n(seat.extraSeats) }) })),
  ];
  return (
    <div data-testid="next-changes" className="space-y-2 rounded-control bg-surface p-4 text-ink">
      <p className="font-semibold">{isolateValues(t, 'billing:next.title', { date })}</p>
      <ul className="list-disc space-y-1 ps-5 text-sm">{lines.map(({ key, text }) => <li key={key}>{text}</li>)}</ul>
      <p className="text-sm text-ink-muted">{isolateValues(t, `billing:state.price_${annual ? 'ANNUAL' : 'MONTHLY'}`, { price: usd(periodPrice(plan, next)) })}</p>
      {onUndo && <Button variant="secondary" size="sm" loading={busy} onClick={onUndo}>{t('billing:next.undo')}</Button>}
    </div>
  );
}
