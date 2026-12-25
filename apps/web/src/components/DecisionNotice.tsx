import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { formatInt, type LocaleValue } from '@raseed/shared';
import { useKnownAlertCounts } from '../auth/alertStore';
import { useAuth } from '../auth/AuthProvider';
import { Notice } from './ui/Notice';

const EDIT_REQUESTS_PATH = '/edit-requests';

/** Tells a storekeeper that a manager answered their edit requests (D-219), until they have opened the screen that shows it. */
export function DecisionNotice() {
  const { t, i18n } = useTranslation('alerts');
  const { session } = useAuth();
  const { pathname } = useLocation();
  const decided = useKnownAlertCounts(session)?.decided ?? 0;
  if (decided === 0 || pathname === EDIT_REQUESTS_PATH) return null;
  return (
    <Notice role="status" data-testid="decision-notice">
      <span>{t('decided', { count: decided, n: formatInt(decided, i18n.language as LocaleValue) })}</span>
      <Link to={EDIT_REQUESTS_PATH} className="flex min-h-11 items-center px-3 font-semibold text-brand-700 underline">{t('decidedAction')}</Link>
    </Notice>
  );
}
