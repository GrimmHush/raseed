import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { formatInt, type LocaleValue } from '@raseed/shared';
import { useApi } from '../api/queries';
import { clearKnown, markSettled, ownerKey, useKnownAlertCounts, writeKnown } from '../auth/alertStore';
import { useAuth } from '../auth/AuthProvider';
import { severityOfCounts } from './alertSeverity';
import { useAnnounce } from './ui/LiveAnnouncer';

/** For tests: forget the last known counts. */
export function resetAlertBannerStore() {
  clearKnown();
}

/**
 * The alert strip of HANDOVER 7.8 / D-027, on every authenticated screen, tiered by severity (M21, owner ruling
 * 2026-12-18): red only when something is urgent, saying how many, with the rest as a separate "more to check";
 * amber when only alerts to check are open; nothing when only follow-ups are (they stay on the alerts page and in
 * the nav count). One read per navigation; only the latest read may set state, so a slow answer for an earlier
 * page cannot overwrite a newer one. A failed read keeps the last known counts (a blip must not read as all clear);
 * with none known it shows a muted marker.
 */
export function AlertBanner() {
  const { t, i18n } = useTranslation('alerts');
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const api = useApi();
  const { pathname } = useLocation();
  const owner = ownerKey(session);
  const counts = useKnownAlertCounts(session);
  const urgent = counts?.urgent ?? null;
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const signedIn = owner !== null;
  const announce = useAnnounce();

  // A rise in the urgent count is said once. The baseline is the count at mount (carried over in the store
  // when the shell remounts on navigation), so neither the first read nor a remount speaks, nor a fall, nor
  // a rise in the alerts that are not urgent.
  const lastUrgent = useRef(urgent);
  useEffect(() => {
    const before = lastUrgent.current;
    lastUrgent.current = urgent;
    if (before !== null && urgent !== null && urgent > before) announce(t('banner_urgent', { count: urgent, n: formatInt(urgent, locale) }));
  }, [announce, locale, t, urgent]);

  useEffect(() => {
    if (owner === null) return;
    const mine = ++latest.current;
    let stale = false;
    void (async () => {
      try {
        const { counts: byType } = await api.alertCounts();
        // An answer without them is a failed read, never "all clear".
        if (!byType) throw new Error('alerts: no counts');
        if (stale || mine !== latest.current) return;
        setFailed(false);
        writeKnown(owner, severityOfCounts(byType));
      } catch {
        if (stale || mine !== latest.current) return;
        setFailed(true);
        // M22 T15: the shell's first-load hold ends on a failed read as on an answer.
        markSettled(owner);
      }
    })();
    return () => {
      // Unmount or the next navigation: whatever is still in flight is stale.
      stale = true;
    };
  }, [api, owner, pathname]);

  if (!signedIn) return null;
  if (counts === null) {
    // Only after a failed first read; before it settles there is nothing to say.
    return failed ? (
      <Link
        to="/alerts"
        data-testid="alert-banner-unknown"
        className="flex min-h-11 items-center bg-slate-100 px-4 text-sm text-ink-muted hover:bg-slate-200"
      >
        {t('unknown')}
      </Link>
    ) : null;
  }
  const others = counts.attention + counts.followUp;
  if (counts.urgent > 0) {
    return (
      <Link
        to="/alerts"
        data-testid="alert-banner"
        data-severity="urgent"
        className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 bg-danger-700 px-4 py-2 text-sm font-semibold text-white hover:bg-danger-600"
      >
        <span>{t('banner_urgent', { count: counts.urgent, n: formatInt(counts.urgent, locale) })}</span>
        {/* Its own element, never one sentence built from two plural strings. */}
        {others > 0 && <span data-testid="alert-banner-more" className="font-normal">{t('banner_more', { count: others, n: formatInt(others, locale) })}</span>}
        <span className="ms-auto underline">{t('view')}</span>
      </Link>
    );
  }
  // Follow-ups alone raise no bar: they are reached from the nav count and the alerts page.
  if (counts.attention === 0) return null;
  return (
    <Link
      to="/alerts"
      data-testid="alert-banner"
      data-severity="attention"
      className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 bg-warning-50 px-4 py-2 text-sm font-semibold text-warning-700"
    >
      <span>{t('banner_check', { count: counts.attention, n: formatInt(counts.attention, locale) })}</span>
      <span className="ms-auto underline">{t('view')}</span>
    </Link>
  );
}
