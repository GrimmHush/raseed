import { useTranslation } from 'react-i18next';
import { StockCountStatus, type StockCountStatusValue } from '@raseed/shared';
import { Badge } from '../ui/Badge';

const TONE = { [StockCountStatus.OPEN]: 'info', [StockCountStatus.POSTED]: 'success', [StockCountStatus.CANCELLED]: 'neutral' } as const;

export function CountStatusBadge({ status }: { status: StockCountStatusValue }) {
  const { t } = useTranslation('counts');
  return <Badge tone={TONE[status]}>{t(`status.${status}`)}</Badge>;
}
