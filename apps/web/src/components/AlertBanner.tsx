import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';

/**
 * The red strip of HANDOVER 7.8 / D-027, on every authenticated screen. One read per navigation;
 * only the latest read may set state, so a slow answer for an earlier page cannot overwrite a newer
 * one. The count is the number of alerts the server returned. A failed read hides the strip: the
 * alerts page, which does show its error, is one click away from the nav.
 */
export function AlertBanner() {
  const { t } = useTranslation('alerts');
  const { session } = useAuth();
  const api = useApi();
  const { pathname } = useLocation();
  const [total, setTotal] = useState(0);
  const latest = useRef(0);
  const signedIn = session !== null;

  useEffect(() => {
    if (!signedIn) return;
    const mine = ++latest.current;
    let stale = false;
    void (async () => {
      try {
        const result = await api.listAlerts();
        if (stale || mine !== latest.current) return;
        setTotal(Array.isArray(result?.alerts) ? result.alerts.length : 0);
      } catch {
        if (stale || mine !== latest.current) return;
        setTotal(0);
      }
    })();
    return () => {
      // Unmount or the next navigation: whatever is still in flight is stale.
      stale = true;
    };
  }, [api, signedIn, pathname]);

  if (!signedIn || total === 0) return null;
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
