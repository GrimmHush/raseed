import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_TIMEZONE, dayInZone, type LocaleValue } from '@raseed/shared';
import { useSubscription } from '../auth/useSubscription';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { formatClock, formatDay, formatInstant } from './relativeTime';

// The key carries startsAt exactly as /me sent it, so a rescheduled window shows again.
const storageKey = (startsAt: string) => `raseed.maintenanceDismissed.${startsAt}`;

function wasDismissed(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

/**
 * M26: the planned-maintenance notice (`GET /me` `maintenance`), shown to every signed-in user until they dismiss
 * it. Times are the company's (D-024). A value that does not parse renders nothing: a bad notice must not break the shell.
 */
export function MaintenanceBanner() {
  const { t, i18n } = useTranslation('common');
  const { maintenance, timeZone } = useSubscription();
  const [dismissedNow, setDismissedNow] = useState<string | null>(null);
  if (!maintenance) return null;

  const start = Date.parse(maintenance.startsAt);
  const end = Date.parse(maintenance.endsAt);
  if (Number.isNaN(start) || Number.isNaN(end) || Date.now() >= end) return null;
  const key = storageKey(maintenance.startsAt);
  if (dismissedNow === key || wasDismissed(key)) return null;

  const zone = timeZone ?? DEFAULT_TIMEZONE;
  const locale = i18n.language as LocaleValue;
  let text: string;
  if (Date.now() >= start) {
    text = t('maintenance.underWay', { to: formatClock(end, zone, locale) });
  } else if (dayInZone(new Date(start), zone) === dayInZone(new Date(end), zone)) {
    text = t('maintenance.planned', { date: formatDay(start, zone, locale), from: formatClock(start, zone, locale), to: formatClock(end, zone, locale) });
  } else {
    text = t('maintenance.plannedAcross', { from: formatInstant(start, zone, locale), to: formatInstant(end, zone, locale) });
  }

  function dismiss() {
    try {
      localStorage.setItem(key, '1');
    } catch {
      // Storage blocked: it hides for this page view only.
    }
    setDismissedNow(key);
  }

  return (
    <div data-testid="maintenance-banner">
      <Alert tone="info">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{text}</span>
          <Button variant="ghost" size="sm" onClick={dismiss}>{t('maintenance.dismiss')}</Button>
        </div>
      </Alert>
    </div>
  );
}
