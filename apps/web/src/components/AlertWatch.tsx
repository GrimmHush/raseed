import { useEffect, useReducer, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { AlertType, formatInt, type LocaleValue } from '@raseed/shared';
import { useApi } from '../api/queries';
import { clearKnown, markSettled, ownerKey, useKnownAlertCounts, writeKnown } from '../auth/alertStore';
import { useAuth } from '../auth/AuthProvider';
import { EDIT_REQUESTS_CHANGED } from '../routes/editRequestsChanged';
import { forgetClearedAlerts } from '../offline/seenAlerts';
import { showAppBadge } from '../pwa/appBadge';
import { severityOfCounts } from './alertSeverity';
import { useAnnounce } from './ui/LiveAnnouncer';

/** For tests: forget the last known counts. */
export function resetAlertWatchStore() {
  clearKnown();
}

/**
 * The one read of the open alerts per navigation, for the counts beside Alerts in the navigation and on the dashboard
 * (HANDOVER 7.8, D-027). It draws nothing itself (D-217): the count on the
 * Alerts link says it, and UrgentNotice says what is new (D-223). Only the latest read may set state, so a slow answer for an earlier page cannot overwrite a newer
 * one. A failed read keeps the last known counts: a blip must not read as all clear.
 */
export function AlertWatch(): null {
  const { t, i18n } = useTranslation('alerts');
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const api = useApi();
  const { pathname } = useLocation();
  const owner = ownerKey(session);
  const userId = session?.user.id ?? null;
  const counts = useKnownAlertCounts(session);
  const urgent = counts?.urgent ?? null;
  // A decision taken, or an answer seen, moves the counts without a navigation.
  const [changes, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    window.addEventListener(EDIT_REQUESTS_CHANGED, changed);
    return () => window.removeEventListener(EDIT_REQUESTS_CHANGED, changed);
  }, []);
  // The number on the installed app's icon, where the device can draw one. It is as new as the last read.
  useEffect(() => {
    if (urgent !== null) showAppBadge(urgent);
  }, [urgent]);
  const latest = useRef(0);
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
        const { counts: byType, urgent: urgentIds } = await api.alertCounts();
        // An answer without them is a failed read, never "all clear".
        if (!byType) throw new Error('alerts: no counts');
        if (stale || mine !== latest.current) return;
        if (urgentIds && userId !== null) forgetClearedAlerts(userId, urgentIds);
        writeKnown(owner, { ...severityOfCounts(byType), decided: byType[AlertType.EDIT_REQUESTS_DECIDED] ?? 0, ...(urgentIds ? { urgentIds } : {}) });
      } catch {
        if (stale || mine !== latest.current) return;
        // M22 T15: the shell's first-load hold ends on a failed read as on an answer.
        markSettled(owner);
      }
    })();
    return () => {
      // Unmount or the next navigation: whatever is still in flight is stale.
      stale = true;
    };
  }, [api, owner, userId, pathname, changes]);

  return null;
}
