import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { DEFAULT_TIMEZONE, ERROR_CODES, TRIAL_DAYS, dayInZone } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { useSubscription } from '../auth/useSubscription';

/** How long "Resend email" stays off after a send. The server also limits it to 3 an hour per user. */
export const RESEND_COOLDOWN_SECONDS = 60;

/**
 * M11 Task 5 (gap 9), below the subscription banner. Keyed ONLY on GET /me `trialVerification` (never on
 * emailVerified), shown to whoever /me says (the API returns non-null for the signup owner alone):
 *   'available'   verify to keep the 7-day trial, else it ends on <trialEndsAt>; once READ_ONLY (the short
 *                 trial has lapsed), "your trial has ended, verify to get back to 7 days". "Resend email" with a cooldown
 *   'phone-only'  the real trial end (never a day count: a pre-M11 phone-only company keeps its 7-day trial,
 *                 M11-d) and how to upgrade; once READ_ONLY, that the trial has ended (no resend: there is no address)
 *   null          nothing
 * Verifying (the /verify-email page refetches /me) or a 409 ALREADY_VERIFIED makes it disappear.
 */
export function VerificationBanner() {
  const { t } = useTranslation('auth');
  const { session, authedFetch } = useAuth();
  const { subscription, timeZone, trialVerification, refetch } = useSubscription();
  const { forError } = useErrorText();
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  // 409 EMAIL_NOT_SET: there is nothing to resend to, so the button goes and the error stays.
  const [noEmail, setNoEmail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  if (!session || !trialVerification) return null;

  function startCooldown() {
    setCooldown(RESEND_COOLDOWN_SECONDS);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      setCooldown((left) => {
        if (left <= 1) {
          if (timer.current) clearInterval(timer.current);
          timer.current = null;
          return 0;
        }
        return left - 1;
      });
    }, 1000);
  }

  async function resend() {
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      await authedFetch('/me/verification-email', { method: 'POST' });
      setSent(true);
      startCooldown();
    } catch (e) {
      if (e instanceof ApiError && e.code === ERROR_CODES.ALREADY_VERIFIED) void refetch();
      else {
        setError(forError(e));
        if (e instanceof ApiError && e.code === ERROR_CODES.EMAIL_NOT_SET) setNoEmail(true);
        // A throttled user waits too; a transient failure may retry at once.
        if (e instanceof ApiError && e.code === ERROR_CODES.RATE_LIMITED) startCooldown();
      }
    } finally {
      setBusy(false);
    }
  }

  const phoneOnly = trialVerification === 'phone-only';
  const date = subscription?.trialEndsAt
    ? dayInZone(new Date(subscription.trialEndsAt), timeZone ?? session.company.timezone ?? DEFAULT_TIMEZONE)
    : '';
  // READ_ONLY here can only be the lapsed, never-paid trial (/me returns a variant only while periodEndsAt is null),
  // so the stored end date is in the past and is not shown.
  const ended = subscription?.status === 'READ_ONLY';
  let text: string;
  if (phoneOnly) {
    text = ended
      ? t('verifyBanner.phoneOnlyEnded')
      : date ? t('verifyBanner.phoneOnly', { date }) : t('verifyBanner.phoneOnlyNoDate');
  } else {
    text = ended
      ? t('verifyBanner.readOnly', { count: TRIAL_DAYS, days: TRIAL_DAYS })
      : date ? t('verifyBanner.available', { count: TRIAL_DAYS, days: TRIAL_DAYS, date }) : t('verifyBanner.availableNoDate', { count: TRIAL_DAYS, days: TRIAL_DAYS });
  }

  return (
    <div
      data-testid="verification-banner"
      data-variant={trialVerification}
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-warning-50 px-4 py-2 text-sm font-semibold text-warning-700"
    >
      <span>{text}</span>
      <span className="flex flex-wrap items-center gap-3">
        {phoneOnly ? (
          <Link to="/settings/billing" className="min-h-11 content-center underline">{t('verifyBanner.goToBilling')}</Link>
        ) : noEmail ? null : (
          <button
            type="button"
            onClick={() => void resend()}
            disabled={busy || cooldown > 0}
            className="min-h-11 px-2 underline disabled:no-underline disabled:opacity-60"
          >
            {cooldown > 0 ? t('verifyBanner.resendWait', { seconds: cooldown }) : t('verifyBanner.resend')}
          </button>
        )}
        <span role="status" className="font-normal">{error ?? (sent ? t('verifyBanner.sent') : '')}</span>
      </span>
    </div>
  );
}
