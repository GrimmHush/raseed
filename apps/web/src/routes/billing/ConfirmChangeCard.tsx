import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { PaddlePreview } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { FocusOnShow } from './FocusOnShow';
import { useMoney } from './money';
import type { PendingChange } from './useCardPurchases';

/** The last step before a card is charged or a plan gets smaller. */
export function ConfirmChangeCard({ pending, day, busy, onConfirm, onDismiss }: {
  pending: PendingChange;
  day: (iso: string) => string;
  busy: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('billing');
  const purchase = pending.kind === 'purchase';
  const title = purchase ? pending.title : t('billing:change.downgradeTitle', { plan: t(`billing:plans.${pending.planId}`) });
  return (
    <FocusOnShow>
      <Card title={title} className="space-y-3 !border-brand-300">
        {purchase
          ? <Charge preview={pending.preview} day={day} />
          : <p className="text-sm text-ink">{t('billing:change.downgradeBody')}</p>}
        <div className="flex flex-wrap gap-2">
          <Button writes loading={busy} onClick={onConfirm}>{t(purchase ? 'billing:change.confirm' : 'billing:change.confirmDowngrade')}</Button>
          <Button variant="ghost" disabled={busy} onClick={onDismiss}>{t('billing:quote.dismiss')}</Button>
        </div>
      </Card>
    </FocusOnShow>
  );
}

function Charge({ preview, day }: { preview: PaddlePreview; day: (iso: string) => string }) {
  const { t } = useTranslation('billing');
  const { minor } = useMoney();
  const amount = (value: number) => minor(value, preview.currency);
  return (
    <>
      <p className="text-sm text-ink">{t('billing:change.chargedNow')}</p>
      <dl data-testid="charge-today" className="max-w-sm space-y-1 text-sm text-ink">
        <Line label={t('billing:change.net')}>{amount(preview.netMinor)}</Line>
        <Line label={t('billing:change.tax')}>{amount(preview.taxMinor)}</Line>
        <Line label={t('billing:change.total')} strong>{amount(preview.totalMinor)}</Line>
      </dl>
      {preview.atMinimum && <p className="text-sm text-ink">{t('billing:change.minimum')}</p>}
      {preview.nextTotalMinor !== null && preview.nextBilledAt && (
        <p data-testid="charge-next" className="text-sm text-ink">
          {isolateValues(t, 'billing:change.next', {
            amount: amount(preview.nextTotalMinor),
            date: <bdi className="tabular-nums">{day(preview.nextBilledAt)}</bdi>,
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
