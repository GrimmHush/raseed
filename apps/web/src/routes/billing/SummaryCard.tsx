import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { SubscriptionStatus, formatInt, type BillingSummary, type LocaleValue } from '@raseed/shared';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';

function endDateOf(sub: BillingSummary['subscription']) {
  if (sub.status === SubscriptionStatus.TRIALING) return { labelKey: 'billing:summary.trialEnds', value: sub.trialEndsAt };
  if (sub.status === SubscriptionStatus.GRACE) return { labelKey: 'billing:summary.graceEnds', value: sub.graceEndsAt };
  return { labelKey: 'billing:summary.periodEnd', value: sub.periodEndsAt };
}

/** The subscription at a glance. `nextPayment` and `children` are the card page's additions. */
export function SummaryCard({ summary, day, nextPayment, children }: {
  summary: BillingSummary;
  day: (iso: string) => string;
  nextPayment?: string | null;
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation('billing');
  const locale = i18n.language as LocaleValue;
  const sub = summary.subscription;
  const status = sub.status;
  const endDate = endDateOf(sub);
  return (
    <Card title={t('billing:summary.title')} className="space-y-3">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <Item label={t('billing:summary.status')} testId="billing-status">
          <Badge tone={status === SubscriptionStatus.ACTIVE ? 'success' : status === SubscriptionStatus.TRIALING ? 'info' : status === SubscriptionStatus.GRACE ? 'warning' : 'danger'}>
            {t(`billing:status.${status}`)}
          </Badge>
          {sub.daysLeft !== null && <> · <span>{t('billing:daysLeft', { count: sub.daysLeft })}</span></>}
        </Item>
        <Item label={t('billing:summary.plan')} testId="billing-plan">
          {t(`billing:plans.${sub.planId}`)} · {t(`billing:interval.${sub.interval}`)}
        </Item>
        {endDate.value && <Item label={t(endDate.labelKey)} testId="billing-period-end">{day(endDate.value)}</Item>}
        {nextPayment && <Item label={t('billing:summary.nextPayment')} testId="billing-next-payment">{day(nextPayment)}</Item>}
        <Item label={t('billing:summary.projects')} testId="billing-projects">
          {summary.usage.projects.max === null
            ? t('billing:summary.projectsUnlimited', { used: formatInt(summary.usage.projects.used, locale) })
            : t('billing:summary.projectsUsage', {
              used: formatInt(summary.usage.projects.used, locale),
              max: formatInt(summary.usage.projects.max, locale),
            })}
        </Item>
      </dl>
      <div>
        <h3 className="text-sm font-semibold text-ink">{t('billing:summary.seats')}</h3>
        <ul className="mt-1 space-y-1 text-sm text-ink">
          {summary.usage.seats.map((seat) => (
            <li key={seat.projectId}>
              <bdi>{seat.name}</bdi>: {t('billing:summary.seatUsage', { count: seat.total, used: formatInt(seat.used, locale), total: formatInt(seat.total, locale) })}
            </li>
          ))}
        </ul>
      </div>
      {children}
    </Card>
  );
}

function Item({ label, testId, children }: { label: string; testId: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-ink-subtle">{label}</dt>
      <dd data-testid={testId} className="text-ink">{children}</dd>
    </div>
  );
}
