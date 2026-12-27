import { useTranslation } from 'react-i18next';
import { SubscriptionStatus, type PlatformCompanyRow, type SubscriptionStatusValue } from '@raseed/shared';
import { Badge } from '../components/ui/Badge';

const TONES: Record<SubscriptionStatusValue, 'success' | 'info' | 'warning' | 'danger' | 'neutral'> = {
  [SubscriptionStatus.TRIALING]: 'info',
  [SubscriptionStatus.ACTIVE]: 'success',
  [SubscriptionStatus.GRACE]: 'warning',
  [SubscriptionStatus.READ_ONLY]: 'danger',
  [SubscriptionStatus.CANCELLED]: 'neutral',
};

export function CompanyStatus({ status }: { status: PlatformCompanyRow['status'] }) {
  const { t } = useTranslation('platform');
  return <Badge tone={status ? TONES[status] : 'neutral'}>{t(`status.${status ?? 'none'}`)}</Badge>;
}

/** "Professional, monthly": the plan by its name, with how often it is paid for. */
export function usePlanName(): (company: Pick<PlatformCompanyRow, 'planId' | 'interval'>) => string {
  const { t } = useTranslation('platform');
  return ({ planId, interval }) => {
    if (!planId) return t('none');
    const plan = t(`plan.${planId}`);
    return interval ? t('planEvery', { plan, interval: t(`interval.${interval}`) }) : plan;
  };
}
