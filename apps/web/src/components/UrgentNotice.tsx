import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { formatInt, type LocaleValue } from '@raseed/shared';
import { useKnownAlertCounts } from '../auth/alertStore';
import { useAuth } from '../auth/AuthProvider';
import { forgetClearedAlerts, markAlertsSeen, unseenAlerts } from '../offline/seenAlerts';
import { Notice } from './ui/Notice';

const ALERTS_PATH = '/alerts';

/**
 * A card for urgent alerts this user has not seen (D-223): until it is dismissed or the alerts page is opened, and then
 * only for a new one. Not on the dashboard, which lists them by name. AlertWatch says a rise aloud, so this is not a
 * live region of its own.
 */
export function UrgentNotice() {
  const { t, i18n } = useTranslation('alerts');
  const { session } = useAuth();
  const { pathname } = useLocation();
  const userId = session?.user.id ?? null;
  const ids = useKnownAlertCounts(session)?.urgentIds;
  const [, setDismissals] = useState(0);
  const reading = pathname === ALERTS_PATH;

  useEffect(() => {
    if (userId === null || ids === undefined) return;
    if (reading) markAlertsSeen(userId, ids);
    else forgetClearedAlerts(userId, ids);
  }, [ids, reading, userId]);

  if (userId === null || ids === undefined || reading || pathname === '/') return null;
  const fresh = unseenAlerts(userId, ids).length;
  if (fresh === 0) return null;

  function dismiss() {
    if (userId === null || ids === undefined) return;
    markAlertsSeen(userId, ids);
    setDismissals((n) => n + 1);
  }

  return (
    <Notice tone="urgent" data-testid="urgent-notice">
      <span className="font-semibold">{t('fresh', { count: fresh, n: formatInt(fresh, i18n.language as LocaleValue) })}</span>
      <span className="flex flex-wrap items-center gap-2">
        <Link to={ALERTS_PATH} className="flex min-h-11 items-center px-3 font-semibold text-brand-700 underline">{t('view')}</Link>
        <button type="button" onClick={dismiss} className="min-h-11 px-3 text-ink-muted">{t('dismiss')}</button>
      </span>
    </Notice>
  );
}
