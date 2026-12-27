import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { Role, SubscriptionStatus } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { useSubscription } from '../auth/useSubscription';
import { Notice } from './ui/Notice';
import { dismissMfaNudge, isMfaNudgeDismissed } from '../offline/localUserState';

/** Where two-step sign-in is set up: the account page's "Two-step sign-in" card. */
export const MFA_SETTINGS_PATH = '/account/password';
/** The card's anchor on that page. */
export const MFA_SETTINGS_ANCHOR = 'two-step';

/** Subscription states whose own banner (red, about what every user can do) must not have this one beside it. */
const URGENT: readonly string[] = [SubscriptionStatus.GRACE, SubscriptionStatus.READ_ONLY, SubscriptionStatus.CANCELLED];

/**
 * M14 (O1, D-110): a quiet reminder to MANAGEMENT whose own GET /me says two-step sign-in is off. Dismissible per user
 * for 30 days (offline/localUserState.ts). It steps aside, rather than stacking a third strip, while a more urgent
 * banner speaks: the email-verification banner (the trial depends on it) and the grace / read-only one. Never in
 * offline mode (nothing can be set up there), never on the account page that sets it up, never on platform screens.
 */
export function MfaNudgeBanner() {
  const { t } = useTranslation('auth');
  const { session, offline } = useAuth();
  const { mfaEnrolled, trialVerification, subscription } = useSubscription();
  const { pathname } = useLocation();
  const userId = session?.user.id ?? null;
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);

  if (!session || !userId || session.user.role !== Role.MANAGEMENT || mfaEnrolled !== false || offline) return null;
  if (trialVerification || (subscription && URGENT.includes(subscription.status))) return null;
  if (pathname === MFA_SETTINGS_PATH || pathname.startsWith('/platform')) return null;
  if (dismissedFor === userId || isMfaNudgeDismissed(userId)) return null;

  function dismiss() {
    if (!userId) return;
    dismissMfaNudge(userId);
    setDismissedFor(userId);
  }

  return (
    <Notice data-testid="mfa-nudge">
      <span>{t('mfa.nudge.message')}</span>
      <span className="-ms-3 flex flex-wrap items-center gap-2 sm:ms-0">
        <Link
          to={`${MFA_SETTINGS_PATH}#${MFA_SETTINGS_ANCHOR}`}
          className="flex min-h-11 items-center px-3 font-semibold text-brand-700 underline"
        >
          {t('mfa.nudge.action')}
        </Link>
        <button type="button" onClick={dismiss} className="min-h-11 px-3 text-ink-muted">
          {t('mfa.nudge.dismiss')}
        </button>
      </span>
    </Notice>
  );
}
