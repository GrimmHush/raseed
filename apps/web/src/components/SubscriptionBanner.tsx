import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { DEFAULT_TIMEZONE, Role, SubscriptionStatus, dayInZone } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { useSubscription } from '../auth/useSubscription';

/** A trial warns from this many days before it ends. */
const TRIAL_WARNING_DAYS = 2;

const storageKey = (companyId: string, day: string) => `raseed.graceBannerDismissed.${companyId}.${day}`;

function wasDismissed(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

/**
 * D-054, on every signed-in screen above the alert strip:
 *   TRIALING, 2 days or fewer left   amber warning, MANAGEMENT only (D-096: only management can pay, and
 *                                    nothing has changed yet for anyone else)
 *   GRACE                            red, with the days until read-only; dismissible for the current company day
 *   READ_ONLY, CANCELLED             red, not dismissible
 * Grace and read-only show to every role, because they change what every user can do. Management is sent
 * to billing; every other role is told to ask their manager. The server decides what is refused; this
 * only says so.
 */
export function SubscriptionBanner() {
  const { t } = useTranslation('billing');
  const { session } = useAuth();
  const { subscription, timeZone } = useSubscription();
  const [dismissedNow, setDismissedNow] = useState<string | null>(null);
  if (!session || !subscription) return null;

  const { status, daysLeft } = subscription;
  let text: string;
  let tone: 'warning' | 'danger';
  let dismissKey: string | null = null;
  const management = session.user.role === Role.MANAGEMENT;
  if (status === SubscriptionStatus.TRIALING && daysLeft !== null && daysLeft <= TRIAL_WARNING_DAYS) {
    if (!management) return null;
    text = t('banner.trialing', { count: daysLeft });
    tone = 'warning';
  } else if (status === SubscriptionStatus.GRACE) {
    text = t('banner.grace', { count: daysLeft ?? 0 });
    tone = 'danger';
    // The company's own day (D-024), so "today" changes at the company's midnight, not the phone's.
    const day = dayInZone(new Date(), timeZone ?? session.company.timezone ?? DEFAULT_TIMEZONE);
    dismissKey = storageKey(session.company.id, day);
    if (dismissedNow === dismissKey || wasDismissed(dismissKey)) return null;
  } else if (status === SubscriptionStatus.READ_ONLY) {
    text = t('banner.readOnly');
    tone = 'danger';
  } else if (status === SubscriptionStatus.CANCELLED) {
    text = t('banner.cancelled');
    tone = 'danger';
  } else {
    return null;
  }

  function dismiss() {
    if (!dismissKey) return;
    try {
      localStorage.setItem(dismissKey, '1');
    } catch {
      // Storage blocked: it hides for this page view only.
    }
    setDismissedNow(dismissKey);
  }

  const colour = tone === 'danger' ? 'bg-danger-700 text-white' : 'bg-warning-50 text-warning-700';
  return (
    <div
      role="status"
      data-testid="subscription-banner"
      data-tone={tone}
      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 text-sm font-semibold ${colour}`}
    >
      <span>{text}</span>
      <span className="flex items-center gap-3">
        {management ? (
          <Link to="/settings/billing" className="min-h-11 content-center underline">{t('banner.goToBilling')}</Link>
        ) : (
          <span className="font-normal">{t('banner.askManager')}</span>
        )}
        {dismissKey && (
          <button type="button" onClick={dismiss} className="min-h-11 px-2 font-normal underline">{t('banner.dismiss')}</button>
        )}
      </span>
    </div>
  );
}
