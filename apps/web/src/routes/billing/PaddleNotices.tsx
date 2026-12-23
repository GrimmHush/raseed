import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isolateValues } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { FocusOnShow } from './FocusOnShow';
import { useMoney } from './money';
import type { DoneChange } from './useCardPurchases';
import type { usePaidReturn } from './usePaidReturn';

/** How the payment just made stands, for a user back from the checkout page. */
export function PaidNotice({ phase }: { phase: ReturnType<typeof usePaidReturn> }) {
  const { t } = useTranslation('billing');
  if (phase === 'idle') return null;
  if (phase === 'timeout') return <Alert tone="warning">{t('billing:paid.timeout')}</Alert>;
  return <Status waiting={phase === 'confirming'}>{t(`billing:paid.${phase}`)}</Status>;
}

export function DoneNotice({ done }: { done: DoneChange }) {
  const { t } = useTranslation('billing');
  const { minor } = useMoney();
  const charged = done.kind === 'purchase' && done.preview.totalMinor > 0;
  return (
    <FocusOnShow>
      <Status>
        {charged
          ? isolateValues(t, 'billing:change.donePaid', { amount: minor(done.preview.totalMinor, done.preview.currency) })
          : t(done.kind === 'purchase' ? 'billing:change.done' : 'billing:change.doneDowngrade')}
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
