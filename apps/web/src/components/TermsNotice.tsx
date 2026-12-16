import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { DEFAULT_TIMEZONE, Role, SubscriptionStatus, dayInZone } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { useSubscription } from '../auth/useSubscription';
import { isolateValues } from './isolateName';
import { useLegalStatus } from './shell/LegalStatus';

/**
 * M17c (T5, T7, C7): the terms notice in the shell, for MANAGEMENT only (the status is read once by
 * LegalStatusProvider). Acceptance is by continued use, so the accept-or-cancel dialog is gone. What remains is the
 * scheduled-cancel banner (T7): while a cancel is scheduled and has not taken effect (`cancelsAt`), it says when the
 * subscription ends and that a renewal takes the terms then in effect, with a link to Billing. The banner for a new
 * Terms version (T3, C6) is M17c Task 3's.
 */
export function TermsNotice() {
  const { t } = useTranslation('legal');
  const { session, offline } = useAuth();
  const { status } = useLegalStatus();
  const { subscription } = useSubscription();
  const isManager = session?.user.role === Role.MANAGEMENT;
  // T7b: nothing until the subscription is known (null while /me loads), so a CANCELLED company never sees a flash.
  if (!session || !isManager || offline || !status?.cancelsAt || !subscription) return null;
  if (subscription.status === SubscriptionStatus.CANCELLED) return null;
  const zone = session.company.timezone ?? DEFAULT_TIMEZONE;
  return (
    <div
      data-testid="terms-banner"
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-brand-50 px-4 py-2 text-sm text-brand-700"
    >
      <span>{isolateValues(t, 'banner.leaving', { date: <bdi className="tabular-nums">{dayInZone(new Date(status.cancelsAt), zone)}</bdi> })}</span>
      <Link to="/settings/billing" className="inline-flex min-h-11 items-center px-2 font-semibold underline">{t('banner.billing')}</Link>
    </div>
  );
}
