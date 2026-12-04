import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useOffline } from '../offline/OfflineProvider';

/**
 * The header's sync status (D-046): online or offline, how many of the signed-in user's entries wait
 * to sync, and an amber badge when any of them came back as sync issues. It opens /sync.
 */
export function SyncIndicator() {
  const { t } = useTranslation('offline');
  const offline = useOffline();
  if (!offline) return null;
  const { online, pending, issues } = offline;

  return (
    <Link
      to="/sync"
      className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-slate-600 hover:bg-slate-100"
    >
      <span className="sr-only">{t('indicator.label')}</span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className={`size-2 rounded-full ${online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
        <span data-testid="sync-status">{online ? t('indicator.online') : t('indicator.offline')}</span>
      </span>
      {pending > 0 && <span data-testid="sync-pending">{t('indicator.waiting', { count: pending })}</span>}
      {issues > 0 && (
        <span data-testid="sync-issues" className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
          {t('indicator.issues', { count: issues })}
        </span>
      )}
    </Link>
  );
}
