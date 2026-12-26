import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES } from '@raseed/shared';
import { ApiError, NETWORK_ERROR } from '../../api/client';
import { useErrorText } from '../../auth/formErrors';
import type { DowngradeBlock } from './DowngradeBlocked';

/**
 * M17 (M17-e, M17-q): the BILLING_ACTION_UNAVAILABLE reasons with their own copy (`billing:unavailable.<reason>`);
 * any other reason reads the generic error. M18 (O4): `REFUND_ENDED_ACCESS`, an undo after a refund ended access; the
 * undo button stays (the server decides), and the copy says to subscribe again instead. The rest are M31's (D-203).
 */
const UNAVAILABLE_REASONS = new Set([
  'CANCEL_SCHEDULED', 'CANCEL_NOT_SCHEDULED', 'RENEWAL_PENDING', 'REFUND_ENDED_ACCESS',
  'CARD_PAYMENT_DUE', 'NO_CARD_SUBSCRIPTION', 'CHANGE_IN_PROGRESS', 'RENEWAL_DUE', 'PREVIEW_OUTDATED', 'NO_CHANGE', 'AT_RENEWAL', 'EXTRA_PROJECTS_MAX', 'ALREADY_SUBSCRIBED', 'SUBSCRIPTION_ENDED',
]);

/** What was asked, when a failed answer must say what it means for that request. `later` and `paddle` charge nothing. */
export type BillingRequest = 'change' | 'later' | 'cancel' | 'undo' | 'paddle';

const { PAYMENT_REQUEST_DECLINED, PAYMENT_PROVIDER_UNAVAILABLE } = ERROR_CODES;

/** The `billing:failure.*` key for a failed request, or null when the error's own text is right. */
function failureKey(error: unknown, request: BillingRequest | undefined): string | null {
  if (!request) return null;
  const status = error instanceof ApiError ? error.status : 0;
  const code = error instanceof ApiError ? error.code : null;
  if (request === 'change') {
    if (code === PAYMENT_REQUEST_DECLINED) return 'changeDeclined';
    // No clear refusal: the card may have been charged, so never "it failed, try again".
    return status >= 500 || code === NETWORK_ERROR || code === null ? 'changeUnknown' : null;
  }
  // Paddle may have taken it although its answer was lost: asked for again, seats would be added twice.
  if (request === 'later') return status >= 500 || code === NETWORK_ERROR || code === null ? 'laterUnknown' : null;
  const refused = code === PAYMENT_REQUEST_DECLINED || code === PAYMENT_PROVIDER_UNAVAILABLE;
  return refused ? request : null;
}

/** Runs the page's calls one at a time: the busy flag, the translated error, and what blocks a smaller plan. */
export function useBillingAct() {
  const { t } = useTranslation('billing');
  const { forError } = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<DowngradeBlock | null>(null);

  const textFor = useCallback((failure: unknown, request?: BillingRequest) => {
    const reason = failure instanceof ApiError && failure.code === ERROR_CODES.BILLING_ACTION_UNAVAILABLE ? failure.details?.reason : undefined;
    if (typeof reason === 'string' && UNAVAILABLE_REASONS.has(reason)) return t(`billing:unavailable.${reason}`);
    const key = failureKey(failure, request);
    return key ? t(`billing:failure.${key}`) : forError(failure);
  }, [t, forError]);

  /** Clears old messages and runs `run`; answers whether it succeeded. */
  const act = useCallback(async (run: () => Promise<void>, request?: BillingRequest): Promise<boolean> => {
    setError(null);
    setBlocked(null);
    setBusy(true);
    try {
      await run();
      return true;
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === ERROR_CODES.PLAN_DOWNGRADE_BLOCKED) {
        setBlocked((failure.details ?? {}) as DowngradeBlock);
      }
      setError(textFor(failure, request));
      return false;
    } finally {
      setBusy(false);
    }
  }, [textFor]);

  const clear = useCallback(() => {
    setError(null);
    setBlocked(null);
  }, []);

  return { busy, error, setError, blocked, act, clear };
}

export type Act = ReturnType<typeof useBillingAct>['act'];
