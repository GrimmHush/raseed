import { useTranslation } from 'react-i18next';
import { Badge } from './ui/Badge';
import { formatMoney, TransferStatus, type LocaleValue, type TransferStatusValue } from '@raseed/shared';

const TONES: Record<TransferStatusValue, 'warning' | 'success' | 'danger' | 'neutral'> = {
  DISPATCHED: 'warning',
  RECEIVED: 'success',
  PARTIALLY_RECEIVED: 'danger',
  CANCELLED: 'neutral',
};

/**
 * In transit warning, received success, short danger (with the discrepancy value), cancelled neutral. The value is the
 * server's sum, formatted and never computed here; formatMoney keeps Western digits in Arabic.
 */
export function TransferStatusBadge({ status, discrepancyValue }: { status: TransferStatusValue; discrepancyValue?: string }) {
  const { t, i18n } = useTranslation('transfers');
  const short = status === TransferStatus.PARTIALLY_RECEIVED;
  const label =
    short && discrepancyValue !== undefined
      ? t('status.shortValue', { value: formatMoney(discrepancyValue, i18n.language as LocaleValue) })
      : t(`status.${status}`);
  return <Badge tone={TONES[status]}>{label}</Badge>;
}
