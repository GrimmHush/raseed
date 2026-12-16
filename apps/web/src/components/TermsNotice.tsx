import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { DEFAULT_TIMEZONE, Role, SubscriptionStatus, dayInZone } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { useSubscription } from '../auth/useSubscription';
import { isolateValues } from './isolateName';
import { useLegalStatus } from './shell/LegalStatus';

const BANNER = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-brand-50 px-4 py-2 text-sm text-brand-700';

/**
 * M17c (T3, T5, T7, C6, C7): the terms notices in the shell, for MANAGEMENT only (the status is read once by
 * LegalStatusProvider). Acceptance is by continued use, so the accept-or-cancel dialog is gone. Two banners, which can
 * both apply; when they do, the scheduled-cancel one comes first:
 * - the scheduled-cancel banner (T7): while a cancel is scheduled and has not taken effect (`cancelsAt`), when the
 *   subscription ends and that a renewal takes the terms then in effect, with a link to Billing;
 * - the terms-change banner (T3, C6): from `bannerFrom` to `bannerUntil` for the current version unless this user
 *   dismissed it, the owner's copy with a link to `/terms/{version}` and a dismiss button.
 * T7b for both: nothing until the subscription is known (null while /me loads), nothing for a CANCELLED company.
 */
/**
 * Which T3 sentence the terms-change banner says (fix round 1):
 * - before `effectiveAt`, the owner's copy verbatim, with "If you don't agree, you can cancel before {date}." (`message`);
 * - the same without that line while a cancel is already scheduled (c6: `messageNoCancel`);
 * - from `effectiveAt` to the end of the window, the past tense with no cancel line (c1: `changed`).
 */
function changeKey(effectiveAt: string, cancelsAt: string | null, now: number): string {
  if (now >= Date.parse(effectiveAt)) return 'termsBanner.changed';
  return cancelsAt ? 'termsBanner.messageNoCancel' : 'termsBanner.message';
}

export function TermsNotice() {
  const { t } = useTranslation('legal');
  const { session, offline } = useAuth();
  const { status, noteBannerSeen, dismissBanner } = useLegalStatus();
  const { subscription } = useSubscription();
  const isManager = session?.user.role === Role.MANAGEMENT;
  const eligible = !!session && isManager && !offline && !!status && !!subscription && subscription.status !== SubscriptionStatus.CANCELLED;
  const showCancel = eligible && !!status?.cancelsAt;
  const now = Date.now();
  const showChange =
    eligible &&
    !!status?.current &&
    !!status.effectiveAt &&
    !!status.bannerFrom &&
    !!status.bannerUntil &&
    !status.dismissed &&
    now >= Date.parse(status.bannerFrom) &&
    now < Date.parse(status.bannerUntil);

  // One impression per user and version per page load (the provider keeps the count; the shell remounts per route).
  useEffect(() => {
    if (showChange) noteBannerSeen();
  }, [showChange, noteBannerSeen]);

  if (!session || !status || (!showCancel && !showChange)) return null;
  const zone = session.company.timezone ?? DEFAULT_TIMEZONE;
  const day = (iso: string) => <bdi className="tabular-nums">{dayInZone(new Date(iso), zone)}</bdi>;
  return (
    <>
      {showCancel && status.cancelsAt && (
        <div data-testid="terms-banner" className={BANNER}>
          <span>{isolateValues(t, 'banner.leaving', { date: day(status.cancelsAt) })}</span>
          <Link to="/settings/billing" className="inline-flex min-h-11 items-center px-2 font-semibold underline">{t('banner.billing')}</Link>
        </div>
      )}
      {showChange && status.current && status.effectiveAt && (
        <div data-testid="terms-change-banner" className={BANNER}>
          <span>
            {isolateValues(t, changeKey(status.effectiveAt, status.cancelsAt, now), {
              date: day(status.effectiveAt),
              link: (
                <Link to={`/terms/${status.current}`} className="inline-flex min-h-11 items-center font-semibold underline">
                  {t('termsBanner.seeChanges')}
                </Link>
              ),
            })}
          </span>
          <button type="button" onClick={dismissBanner} className="min-h-11 px-2 underline">
            {t('termsBanner.dismiss')}
          </button>
        </div>
      )}
    </>
  );
}
