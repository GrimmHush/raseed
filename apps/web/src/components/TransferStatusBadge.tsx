import { useTranslation } from 'react-i18next';
import { formatMoney, TransferStatus, type LocaleValue, type TransferStatusValue } from '@raseed/shared';

const TONES: Record<TransferStatusValue, string> = {
  DISPATCHED: 'bg-amber-100 text-amber-900',
  RECEIVED: 'bg-emerald-100 text-emerald-900',
  PARTIALLY_RECEIVED: 'bg-red-100 text-red-900',
  CANCELLED: 'bg-slate-100 text-slate-700',
};

/**
 * In transit amber, received green, short red (with the discrepancy value), cancelled slate. The value is the
 * server's sum, formatted and never computed here; formatMoney keeps Western digits in Arabic.
 */
export function TransferStatusBadge({ status, discrepancyValue }: { status: TransferStatusValue; discrepancyValue?: string }) {
  const { t, i18n } = useTranslation('transfers');
  const short = status === TransferStatus.PARTIALLY_RECEIVED;
  const label =
    short && discrepancyValue !== undefined
      ? t('status.shortValue', { value: formatMoney(discrepancyValue, i18n.language as LocaleValue) })
      : t(`status.${status}`);
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TONES[status]}`}>{label}</span>;
}
