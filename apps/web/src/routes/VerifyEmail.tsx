import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ERROR_CODES, TRIAL_DAYS, verifyEmailSchema } from '@raseed/shared';
import { ApiError, NETWORK_ERROR } from '../api/client';
import { publicApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { useSubscription } from '../auth/useSubscription';
import { AuthScreen } from '../components/AuthScreen';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { useDirtyForm } from '../pwa/dirtyForm';

type Stage = 'checking' | 'done' | 'invalid' | 'offline' | 'failed';

/**
 * M11 Task 5 (gap 9): the emailed link (/verify-email?token=...). Public: it redeems the token and issues no
 * session. The token is read once into state and the URL is replaced at once, so it does not stay in the address
 * bar or the history entry, and it is never logged. It posts once on load (a retry only after "offline"/failure).
 * A missing, malformed, spent or expired link all end in the same "invalid" screen; when signed in it points at
 * the banner's "Resend email". On success /me is read again so the banner is gone without a reload.
 */
export function VerifyEmail() {
  const { t } = useTranslation(['auth', 'common']);
  const { forError } = useErrorText();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { session } = useAuth();
  const { refetch } = useSubscription();
  const [token] = useState(() => params.get('token') ?? '');
  const parsed = verifyEmailSchema.safeParse({ token });
  const [stage, setStage] = useState<Stage>(parsed.success ? 'checking' : 'invalid');
  const [failure, setFailure] = useState<string | null>(null);
  // From the API: true only when this verification restored the 7-day trial (M11-a). Otherwise the page says
  // only that the email is verified (already verified, not the signup owner, paid, or past creation + 7 days).
  const [trialRestored, setTrialRestored] = useState(false);
  const started = useRef(false);
  // M21 Task 8: the token lives in this state only (the URL drops it), so a reload would lose the result: a waiting
  // update holds until the next navigation.
  useDirtyForm(parsed.success);
  // The latest refetch, so the one post below does not restart when the provider's callback changes.
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  useEffect(() => {
    if (params.has('token')) void navigate('/verify-email', { replace: true });
  }, [params, navigate]);

  const redeem = useCallback(async () => {
    setStage('checking');
    try {
      const result = await publicApi.verifyEmail({ token });
      setTrialRestored(result.trialRestored === true);
      setStage('done');
      void refetchRef.current();
    } catch (error) {
      if (error instanceof ApiError && error.code === ERROR_CODES.VERIFICATION_TOKEN_INVALID) setStage('invalid');
      else if (error instanceof ApiError && error.code === NETWORK_ERROR) setStage('offline');
      else {
        setFailure(forError(error));
        setStage('failed');
      }
    }
  }, [token, forError]);

  useEffect(() => {
    if (started.current || !verifyEmailSchema.safeParse({ token }).success) return;
    started.current = true;
    void redeem();
  }, [token, redeem]);

  const title = t('auth:verifyEmail.title');
  const continueLink = session ? (
    <Link to="/" className="font-semibold text-brand-700 underline">{t('auth:verifyEmail.continueApp')}</Link>
  ) : (
    <Link to="/login" className="font-semibold text-brand-700 underline">{t('auth:verifyEmail.continueLogin')}</Link>
  );

  if (stage === 'checking') {
    return (
      <AuthScreen title={title} footer={null}>
        <p role="status" className="text-sm">{t('auth:verifyEmail.checking')}</p>
      </AuthScreen>
    );
  }
  if (stage === 'done') {
    return (
      <AuthScreen title={title} footer={continueLink}>
        <p role="status" className="text-sm leading-relaxed">{trialRestored ? t('auth:verifyEmail.done', { count: TRIAL_DAYS, days: TRIAL_DAYS }) : t('auth:verifyEmail.doneShort')}</p>
      </AuthScreen>
    );
  }
  if (stage === 'invalid') {
    return (
      <AuthScreen
        title={title}
        alerts={<Alert>{t('auth:verifyEmail.linkInvalid')}</Alert>}
        footer={continueLink}
      >
        <p className="text-sm leading-relaxed">{session ? t('auth:verifyEmail.resendHint') : t('auth:verifyEmail.loginHint')}</p>
      </AuthScreen>
    );
  }
  return (
    <AuthScreen
      title={title}
      alerts={<Alert>{stage === 'offline' ? t('auth:verifyEmail.offline') : failure}</Alert>}
      footer={continueLink}
    >
      <Button type="button" onClick={() => void redeem()}>{t('auth:verifyEmail.retry')}</Button>
    </AuthScreen>
  );
}
