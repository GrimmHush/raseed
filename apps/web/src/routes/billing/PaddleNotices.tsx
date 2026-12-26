import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval } from '@raseed/shared';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { FocusOnShow } from './FocusOnShow';
import type { DoneChange } from './useCardPurchases';
import type { usePaidReturn } from './usePaidReturn';

/** How the payment just made stands, for a user back from the checkout page. */
export function PaidNotice({ phase }: { phase: ReturnType<typeof usePaidReturn> }) {
  const { t } = useTranslation('billing');
  if (phase === 'idle') return null;
  if (phase === 'timeout') return <Alert tone="warning">{t('billing:paid.timeout')}</Alert>;
  return <Status waiting={phase === 'confirming'}>{t(`billing:paid.${phase}`)}</Status>;
}

function doneKey(done: DoneChange): string {
  if (done.kind === 'downgrade') return 'doneDowngrade';
  if (done.preview.atRenewal) return done.change.kind === 'PLAN' && done.change.interval === BillingInterval.ANNUAL ? 'doneKeptAnnual' : 'doneAtRenewal';
  return done.preview.totalMinor > 0 ? 'donePaid' : 'done';
}

export function DoneNotice({ done }: { done: DoneChange }) {
  const { t } = useTranslation('billing');
  const key = doneKey(done);
  return (
    <FocusOnShow>
      <Status>
        {/* No amount: Paddle prorates by the minute, so the charge can be a cent off the one that was confirmed. */}
        {t(`billing:change.${key}`)}
      </Status>
    </FocusOnShow>
  );
}

/** The renewal was not paid: the one thing to do is give a card that works. */
export function PaymentFailedNotice({ busy, onUpdateCard }: { busy: boolean; onUpdateCard: () => void }) {
  const { t } = useTranslation('billing');
  return (
    <Alert>
      <p>{t('billing:card.failed')}</p>
      <Button className="mt-2" loading={busy} onClick={onUpdateCard}>{t('billing:card.updateAndPay')}</Button>
    </Alert>
  );
}

function Status({ waiting = false, children }: { waiting?: boolean; children: ReactNode }) {
  const tone = waiting ? 'border-info-600/40 bg-info-50 text-info-700' : 'border-success-600/40 bg-success-50 text-success-700';
  return <p role="status" className={`rounded-control border px-3 py-2.5 text-sm ${tone}`}>{children}</p>;
}
