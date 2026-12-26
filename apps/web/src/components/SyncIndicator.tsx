import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Badge } from './ui/Badge';
import { useAnnounce } from './ui/LiveAnnouncer';
import { useOffline } from '../offline/OfflineProvider';
import { unsyncedTooLong } from '../offline/sync';

/**
 * The header's sync status (D-046): online or offline, how many of the signed-in user's entries wait
 * to sync, and an amber badge when any of them came back as sync issues, or when the oldest has waited
 * more than 24 hours (M13-f). It opens /sync.
 */
export function SyncIndicator() {
  const { t } = useTranslation('offline');
  const offline = useOffline();
  const announce = useAnnounce();

  // Two transitions are said, once each: going offline, and the queue draining online with no new issue.
  // Nothing is said at mount (the shell remounts on every navigation) or while entries join the queue.
  const last = useRef<{ online: boolean; pending: number; issues: number } | null>(null);
  const present = offline !== null;
  const isOnline = offline?.online ?? false;
  const waiting = offline?.pending ?? 0;
  const issueCount = offline?.issues ?? 0;
  useEffect(() => {
    if (!present) return;
    const before = last.current;
    last.current = { online: isOnline, pending: waiting, issues: issueCount };
    if (!before) return;
    if (before.online && !isOnline) announce(t('indicator.announceOffline'));
    else if (isOnline && before.pending > 0 && waiting === 0 && issueCount <= before.issues) announce(t('indicator.announceSynced'));
  }, [announce, t, present, isOnline, waiting, issueCount]);

  if (!offline) return null;
  const { online, pending, issues, oldestPendingAt } = offline;

  return (
    <Link
      to="/sync"
      data-tour="sync"
      className="flex min-h-11 items-center gap-2 rounded-full px-3 text-sm text-ink-muted transition duration-150 hover:bg-surface"
    >
      <span className="sr-only">{t('indicator.label')}</span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className={`size-2 rounded-full transition-colors duration-150 ${online ? 'bg-success-600' : 'bg-slate-400'}`} />
        {/* On a phone the dot alone says "online" to the eye, so the top bar keeps to one row; offline is always in words. */}
        <span data-testid="sync-status" className={online ? 'sr-only sm:not-sr-only' : undefined}>{online ? t('indicator.online') : t('indicator.offline')}</span>
      </span>
      {pending > 0 && <span data-testid="sync-pending">{t('indicator.waiting', { count: pending })}</span>}
      {pending > 0 && unsyncedTooLong(oldestPendingAt) && (
        <span data-testid="sync-age"><Badge tone="warning">{t('indicator.tooLong')}</Badge></span>
      )}
      {issues > 0 && (
        <span data-testid="sync-issues"><Badge tone="warning">{t('indicator.issues', { count: issues })}</Badge></span>
      )}
    </Link>
  );
}
