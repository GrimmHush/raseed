import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { mfaVerifySchema } from '@raseed/shared';
import { useAuth, type MfaVerified } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AuthScreen } from '../components/AuthScreen';
import { CodeInput, FEW_RECOVERY_CODES, RecoveryCodeInput, useCodeForm } from '../components/MfaParts';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';

interface Props {
  mfaToken: string;
  /** Back to the password step, with the message to show there (an expired or spent challenge), or none. */
  onRestart: (message: string | null) => void;
}

/**
 * M14 (O1, D-110): the tenant sign-in's second step, after POST /auth/login answered 401 MFA_REQUIRED. A 6-digit code
 * from the authenticator, or (toggled) a recovery code. A wrong code (MFA_INVALID_CODE) or a throttle (RATE_LIMITED)
 * keeps the step; MFA_TOKEN_INVALID (expired, used, or the account changed) goes back to the password step. After a
 * recovery code the user is told how many are left, and warned when few are, before the app opens.
 */
export function LoginMfaStep({ mfaToken, onRestart }: Props) {
  const { t } = useTranslation(['auth', 'common']);
  const { verifyMfa } = useAuth();
  const { forIssues } = useErrorText();
  const navigate = useNavigate();
  const form = useCodeForm(onRestart);
  const [useRecovery, setUseRecovery] = useState(false);
  const [spent, setSpent] = useState<(MfaVerified & { recoveryCodesRemaining: number }) | null>(null);

  async function finish(verified: MfaVerified) {
    await verified.finish();
    void navigate('/', { replace: true });
  }

  if (spent) {
    const remaining = spent.recoveryCodesRemaining;
    return (
      <AuthScreen
        title={t('auth:mfa.recoveryUsed.title')}
        subtitle={t('auth:mfa.recoveryUsed.remaining', { count: remaining })}
        alerts={remaining <= FEW_RECOVERY_CODES && <Alert tone="warning">{t('auth:mfa.recoveryUsed.low')}</Alert>}
        footer={null}
      >
        {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the screen's only action, shown in place of the sign-in form */}
        <Button onClick={() => void finish(spent)} className="w-full" autoFocus>{t('auth:mfa.recoveryUsed.continue')}</Button>
      </AuthScreen>
    );
  }

  function toggle() {
    setUseRecovery((v) => !v);
    form.setValue('');
    form.setFieldError(undefined);
    form.setFormError(null);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = mfaVerifySchema.safeParse(useRecovery ? { mfaToken, recoveryCode: form.value } : { mfaToken, code: form.value });
    if (!parsed.success) {
      form.setFieldError(Object.values(forIssues(parsed.error.issues))[0]);
      return;
    }
    const input = parsed.data;
    void form.submit(async () => {
      const verified = await verifyMfa(input);
      if (verified.recoveryCodesRemaining !== undefined) {
        setSpent({ ...verified, recoveryCodesRemaining: verified.recoveryCodesRemaining });
      } else {
        await finish(verified);
      }
    });
  }

  return (
    <AuthScreen
      title={t('auth:mfa.verify.title')}
      subtitle={t(useRecovery ? 'auth:mfa.verify.recoverySubtitle' : 'auth:mfa.verify.subtitle')}
      alerts={form.formError && <Alert>{form.formError}</Alert>}
      footer={<Button variant="ghost" onClick={() => onRestart(null)}>{t('auth:mfa.verify.back')}</Button>}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {useRecovery ? (
          <Field key="recovery" id="recoveryCode" label={t('auth:mfa.verify.recoveryCode')} error={form.fieldError} required unmarked>
            <RecoveryCodeInput value={form.value} onChange={form.setValue} />
          </Field>
        ) : (
          <Field key="code" id="code" label={t('auth:mfa.verify.code')} error={form.fieldError} required unmarked>
            <CodeInput value={form.value} onChange={form.setValue} />
          </Field>
        )}
        <Button type="submit" loading={form.busy} size="lg" className="w-full">{t('auth:mfa.verify.submit')}</Button>
      </form>
      <Button variant="ghost" onClick={toggle} className="w-full">
        {t(useRecovery ? 'auth:mfa.verify.useCode' : 'auth:mfa.verify.useRecovery')}
      </Button>
    </AuthScreen>
  );
}
