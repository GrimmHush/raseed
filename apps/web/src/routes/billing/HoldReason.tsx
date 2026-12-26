import { useTranslation } from 'react-i18next';
import { isolateValues } from '../../components/isolateName';
import type { PurchaseHold } from './purchaseHold';

const COPY: Record<PurchaseHold, string> = {
  cancelling: 'billing:change.cancelling',
  overdue: 'billing:hold.overdue',
  prepaid: 'billing:hold.prepaid',
  trial: 'billing:seats.trialNote',
  inactive: 'billing:hold.inactive',
  noSubscription: 'billing:hold.noSubscription',
};

/** Beside buttons that are there but cannot be used: why, and what to do about it (D-223). */
export function HoldReason({ hold, periodEndsAt, day }: { hold: PurchaseHold; periodEndsAt: string | null; day: (iso: string) => string }) {
  const { t } = useTranslation('billing');
  return (
    <p data-testid="purchase-hold" className="text-sm text-ink">
      {hold === 'prepaid' && periodEndsAt
        ? isolateValues(t, 'billing:hold.prepaidUntil', { date: <bdi className="tabular-nums">{day(periodEndsAt)}</bdi> })
        : t(COPY[hold])}
    </p>
  );
}
