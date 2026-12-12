import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useApi } from '../api/queries';
import { clearKnown, ownerKey, readKnown, subscribeKnown, writeKnown } from '../auth/alertStore';
import { useAuth } from '../auth/AuthProvider';
import { useAnnounce } from './ui/LiveAnnouncer';

/** For tests: forget the last known total. */
export function resetAlertBannerStore() {
  clearKnown();
}

/**
 * The red strip of HANDOVER 7.8 / D-027, on every authenticated screen. One read per navigation;
 * only the latest read may set state, so a slow answer for an earlier page cannot overwrite a newer
 * one. The count is the number of alerts the server returned. A failed read keeps the last known
 * total (a blip must not read as all clear); with none known it shows a muted marker.
 */
export function AlertBanner() {
  const { t } = useTranslation('alerts');
  const { session } = useAuth();
  const api = useApi();
  const { pathname } = useLocation();
  const owner = ownerKey(session);
  const total = useSyncExternalStore(subscribeKnown, () => readKnown(owner));
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const signedIn = owner !== null;
  const announce = useAnnounce();

  // A rise in the count is said once. The baseline is the count at mount (carried over in the store
  // when the shell remounts on navigation), so neither the first read nor a remount speaks, nor a fall.
  const lastTotal = useRef(total);
  useEffect(() => {
    const before = lastTotal.current;
    lastTotal.current = total;
    if (before !== null && total !== null && total > before) announce(t('banner', { count: total }));
  }, [announce, t, total]);

  useEffect(() => {
    if (owner === null) return;
    const mine = ++latest.current;
    let stale = false;
    void (async () => {
      try {
        const result = await api.listAlerts();
        if (stale || mine !== latest.current) return;
        setFailed(false);
        writeKnown(owner, Array.isArray(result?.alerts) ? result.alerts.length : 0);
      } catch {
        if (stale || mine !== latest.current) return;
        setFailed(true);
      }
    })();
    return () => {
      // Unmount or the next navigation: whatever is still in flight is stale.
      stale = true;
    };
  }, [api, owner, pathname]);

  if (!signedIn || total === 0) return null;
  if (total === null) {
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
  return (
    <Link
      to="/alerts"
      data-testid="alert-banner"
      className="flex min-h-11 items-center justify-between gap-3 bg-danger-700 px-4 text-sm font-semibold text-white hover:bg-danger-600"
    >
      <span>{t('banner', { count: total })}</span>
      <span className="underline">{t('view')}</span>
    </Link>
  );
}
