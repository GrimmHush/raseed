import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';

/**
 * Last known total, shared by every banner instance: each screen renders its own AppHeader, so the
 * banner remounts on every navigation and must start from what the previous one knew (no flicker).
 * null means no read has succeeded yet.
 */
let known: number | null = null;
const listeners = new Set<() => void>();
function setKnown(next: number | null) {
  known = next;
  listeners.forEach((l) => l());
}
/** For tests and sign-out: forget the last known total. */
export function resetAlertBannerStore() {
  setKnown(null);
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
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
  const total = useSyncExternalStore(subscribe, () => known);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const signedIn = session !== null;

  useEffect(() => {
    if (!signedIn) {
      setKnown(null);
      return;
    }
    const mine = ++latest.current;
    let stale = false;
    void (async () => {
      try {
        const result = await api.listAlerts();
        if (stale || mine !== latest.current) return;
        setFailed(false);
        setKnown(Array.isArray(result?.alerts) ? result.alerts.length : 0);
      } catch {
        if (stale || mine !== latest.current) return;
        setFailed(true);
      }
    })();
    return () => {
      // Unmount or the next navigation: whatever is still in flight is stale.
      stale = true;
    };
  }, [api, signedIn, pathname]);

  if (!signedIn || total === 0) return null;
  if (total === null) {
    // Only after a failed first read; before it settles there is nothing to say.
    return failed ? (
      <Link
        to="/alerts"
        data-testid="alert-banner-unknown"
        className="flex min-h-11 items-center bg-slate-100 px-4 text-sm text-slate-700 hover:bg-slate-200"
      >
        {t('unknown')}
      </Link>
    ) : null;
  }
  return (
    <Link
      to="/alerts"
      data-testid="alert-banner"
      className="flex min-h-11 items-center justify-between gap-3 bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800"
    >
      <span>{t('banner', { count: total })}</span>
      <span className="underline">{t('view')}</span>
    </Link>
  );
}
