import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, type PaddleChangeInput, type PaddlePreview } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { useMoney } from './money';
import type { PendingChange } from './useCardPurchases';

/** The last step before a card is charged or a plan gets smaller. */
export function ConfirmChangeDialog({ pending, day, busy, onConfirm, onDismiss }: {
  pending: PendingChange;
  day: (iso: string) => string;
  busy: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('billing');
  const purchase = pending.kind === 'purchase';
  const free = purchase && pending.preview.atRenewal;
  return (
    <Dialog
      open
      // Not while it is being charged: the answer must be seen.
      onClose={busy ? () => undefined : onDismiss}
      title={purchase ? pending.title : t('billing:change.downgradeTitle', { plan: t(`billing:plans.${pending.planId}`) })}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={onDismiss}>{t('billing:quote.dismiss')}</Button>
          <Button writes loading={busy} onClick={onConfirm}>{t(free ? 'billing:change.confirmFree' : purchase ? 'billing:change.confirm' : 'billing:change.confirmDowngrade')}</Button>
        </>
      )}
    >
      {purchase
        ? <div className="space-y-3">{free ? <AtRenewal pending={pending} day={day} /> : <Charge preview={pending.preview} newYear={isNewYear(pending.change)} day={day} />}</div>
        : <p className="text-sm text-ink">{t('billing:change.downgradeBody')}</p>}
    </Dialog>
  );
}

/** Moving to annual billing starts a year now; anything else is paid for the rest of the period. */
function isNewYear(change: PaddleChangeInput): boolean {
  return change.kind === 'PLAN' && change.interval === BillingInterval.ANNUAL;
}

/** Nothing is charged today: what is paid, and from when (D-227). */
function AtRenewal({ pending: { change, preview }, day }: { pending: Extract<PendingChange, { kind: 'purchase' }>; day: (iso: string) => string }) {
  const { t } = useTranslation('billing');
  const { minor } = useMoney();
  return (
    <>
      <p className="text-sm text-ink">{t('billing:change.nothingNow')}</p>
      {preview.nextTotalMinor !== null && preview.nextBilledAt && (
        <p data-testid="charge-next" className="text-sm text-ink">
          {isolateValues(t, `billing:change.from_${isNewYear(change) ? 'ANNUAL' : 'MONTHLY'}`, {
            amount: minor(preview.nextTotalMinor, preview.currency),
            date: <bdi className="whitespace-nowrap tabular-nums">{day(preview.nextBilledAt)}</bdi>,
          })}
        </p>
      )}
    </>
  );
}

function Charge({ preview, newYear, day }: { preview: PaddlePreview; newYear: boolean; day: (iso: string) => string }) {
  const { t } = useTranslation('billing');
  const { minor } = useMoney();
  const amount = (value: number) => minor(value, preview.currency);
  return (
    <>
      <p className="text-sm text-ink">{t(newYear ? 'billing:change.chargedYear' : 'billing:change.chargedNow')}</p>
      <dl data-testid="charge-today" className="space-y-1 text-sm text-ink">
        <Line label={t('billing:change.net')}>{amount(preview.netMinor)}</Line>
        <Line label={t('billing:change.tax')}>{amount(preview.taxMinor)}</Line>
        <Line label={t('billing:change.total')} strong>{amount(preview.totalMinor)}</Line>
      </dl>
      {preview.atMinimum && <p className="text-sm text-ink">{t('billing:change.minimum')}</p>}
      {preview.nextTotalMinor !== null && preview.nextBilledAt && (
        <p data-testid="charge-next" className="text-sm text-ink">
          {isolateValues(t, 'billing:change.next', {
            amount: amount(preview.nextTotalMinor),
            date: <bdi className="whitespace-nowrap tabular-nums">{day(preview.nextBilledAt)}</bdi>,
          })}
        </p>
      )}
      <p className="text-sm text-ink-muted">{t('billing:refundRule')}</p>
    </>
  );
}

function Line({ label, strong, children }: { label: string; strong?: boolean; children: ReactNode }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'border-t border-slate-200 pt-1 font-semibold' : ''}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
