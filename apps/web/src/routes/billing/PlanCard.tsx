import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, SubscriptionStatus, formatInt, type BillingPlan, type BillingSummary, type LocaleValue } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { scheduledCancel } from './CancelSubscription';
import { MONTHS_PER_YEAR, useMoney } from './money';

const STATUS_TONE = {
  [SubscriptionStatus.ACTIVE]: 'success',
  [SubscriptionStatus.TRIALING]: 'info',
  [SubscriptionStatus.GRACE]: 'warning',
  [SubscriptionStatus.READ_ONLY]: 'danger',
  [SubscriptionStatus.CANCELLED]: 'danger',
} as const;

/** The subscription at a glance (D-220): the plan, what it costs, what happens next, and `actions` under it. */
export function PlanCard({ summary, plan, day, nextPayment, renews, actions, footer }: {
  summary: BillingSummary;
  plan: BillingPlan;
  day: (iso: string) => string;
  /** When the card is charged next; null when it will not be. */
  nextPayment: string | null;
  /** False for time paid without a card subscription, which ends by itself. */
  renews: boolean;
  actions?: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useTranslation('billing');
  const { status, daysLeft, interval } = summary.subscription;
  const paying = status === SubscriptionStatus.ACTIVE || status === SubscriptionStatus.GRACE;
  return (
    <Card title={t('billing:summary.title')} className="space-y-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p data-testid="billing-plan" className="text-3xl font-semibold tracking-tight text-ink rtl:tracking-normal">
            {t(`billing:plans.${summary.subscription.planId}`)}
          </p>
          <span data-testid="billing-status"><Badge tone={STATUS_TONE[status]}>{t(`billing:status.${status}`)}</Badge></span>
          {status === SubscriptionStatus.TRIALING && daysLeft !== null && <span className="text-sm text-ink-muted">{t('billing:daysLeft', { count: daysLeft })}</span>}
        </div>
        {paying && renews && <Price summary={summary} plan={plan} annual={interval === BillingInterval.ANNUAL} />}
      </div>
      <div className="space-y-1">
        <WhatNext summary={summary} day={day} nextPayment={nextPayment} renews={renews} />
        {renews && summary.paddle?.card && <CardOnFile card={summary.paddle.card} />}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      {footer && <div className="border-t border-slate-200 pt-2">{footer}</div>}
    </Card>
  );
}

/** The plan and its extras, as one price; the parts are listed only when there is more than the plan. */
function Price({ summary, plan, annual }: { summary: BillingSummary; plan: BillingPlan; annual: boolean }) {
  const { t, i18n } = useTranslation('billing');
  const { usd } = useMoney();
  const months = annual ? MONTHS_PER_YEAR : 1;
  const base = annual ? plan.annualPriceUsd : plan.monthlyPriceUsd;
  const extras = [
    { label: t('billing:seats.title'), count: summary.usage.seats.reduce((sum, seat) => sum + seat.extraSeats, 0), each: plan.extraSeatPriceUsd * months },
    { label: t('billing:extraProjects.title'), count: summary.subscription.extraProjects, each: plan.extraProjectPriceUsd * months },
  ].filter((extra) => extra.count > 0);
  const total = extras.reduce((sum, extra) => sum + extra.count * extra.each, base);
  return (
    <div data-testid="billing-price" className="space-y-1 text-ink">
      <p>{isolateValues(t, `billing:state.price_${annual ? 'ANNUAL' : 'MONTHLY'}`, { price: <strong className="font-semibold">{usd(total)}</strong> })}</p>
      {extras.length > 0 && (
        <ul className="text-sm text-ink-muted">
          <li>{t(`billing:plans.${plan.id}`)}: {usd(base)}</li>
          {extras.map(({ label, count, each }) => (
            <li key={label}>{label}: <bdi className="tabular-nums">{formatInt(count, i18n.language as LocaleValue)}</bdi> × {usd(each)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Brand names, the same in every language. */
const CARD_BRANDS: Partial<Record<string, string>> = {
  american_express: 'American Express', diners_club: 'Diners Club', discover: 'Discover', jcb: 'JCB', mada: 'mada',
  maestro: 'Maestro', mastercard: 'Mastercard', union_pay: 'UnionPay', visa: 'Visa',
};

/** Which card is charged (D-221). */
function CardOnFile({ card }: { card: { type: string; last4: string } }) {
  const { t } = useTranslation('billing');
  const brand = CARD_BRANDS[card.type];
  return (
    <p data-testid="billing-card" className="text-sm text-ink-muted">
      {isolateValues(t, brand ? 'billing:card.onFile' : 'billing:card.onFileUnknown', { brand: <bdi>{brand}</bdi>, last4: <bdi className="tabular-nums">{card.last4}</bdi> })}
    </p>
  );
}

/** One sentence: when it renews, ends or stops working, and what that means. */
function WhatNext({ summary, day, nextPayment, renews }: { summary: BillingSummary; day: (iso: string) => string; nextPayment: string | null; renews: boolean }) {
  const { t } = useTranslation('billing');
  const sub = summary.subscription;
  // A subscription over at Paddle is time already paid for: it says when to subscribe again, not that it was cancelled.
  const cancelsAt = summary.paddle?.ended ? null : (scheduledCancel(sub) ?? summary.paddle?.subscription?.cancelsAt ?? null);
  const say = (key: string, date: string | null, testId: string) => (
    <p data-testid={testId} className="text-ink">
      {date ? isolateValues(t, `billing:${key}`, { date: <bdi className="whitespace-nowrap tabular-nums">{day(date)}</bdi> }) : t(`billing:${key}`)}
    </p>
  );
  switch (sub.status) {
    case SubscriptionStatus.TRIALING:
      return sub.trialEndsAt ? say('state.trial', sub.trialEndsAt, 'billing-period-end') : null;
    case SubscriptionStatus.GRACE:
      return sub.graceEndsAt ? say(renews ? 'state.grace' : 'state.lapsed', sub.graceEndsAt, 'billing-period-end') : null;
    case SubscriptionStatus.READ_ONLY:
      return say('state.readOnly', null, 'billing-period-end');
    case SubscriptionStatus.CANCELLED:
      return say('state.cancelled', null, 'billing-period-end');
    default:
      if (cancelsAt) return say('cancel.scheduled', cancelsAt, 'cancel-scheduled');
      if (!renews && sub.periodEndsAt) return say('subscribe.later', sub.periodEndsAt, 'billing-period-end');
      if (nextPayment) return say(summary.paddle?.subscription?.nextInterval === BillingInterval.MONTHLY ? 'state.renewsMonthly' : 'state.renews', nextPayment, 'billing-next-payment');
      return sub.periodEndsAt ? say('state.paidUntil', sub.periodEndsAt, 'billing-period-end') : null;
  }
}
