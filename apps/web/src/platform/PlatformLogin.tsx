import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router-dom';
import { platformLoginSchema } from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { useFormErrors } from '../components/ui/formValidation';
import { Input } from '../components/ui/Input';
import { PasswordInput } from '../components/ui/PasswordInput';
import { PlatformLanguageToggle } from './PlatformApp';
import { PlatformMfa, type MfaStep } from './PlatformMfa';
import { platformEnrollStart, platformLogin, usePlatformAdmin } from './platformClient';
import { BrandMark } from '../components/shell/BrandMark';

export function PlatformLogin() {
  const { t } = useTranslation(['platform', 'common']);
  const { forError, forIssues } = useErrorText();
  const admin = usePlatformAdmin();
  // M10 gap 7: the password answers with a second step, never a session. Held here, in memory, like the token.
  const [step, setStep] = useState<MfaStep | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const parseForm = (element: HTMLFormElement) => {
    const form = new FormData(element);
    return platformLoginSchema.safeParse({ email: form.get('email'), password: form.get('password') });
  };
  const { errors: fieldErrors, refuse, clear, formProps } = useFormErrors((element) => {
    const parsed = parseForm(element);
    return parsed.success ? {} : forIssues(parsed.error.issues);
  });
  const [formError, setFormError] = useState<string | null>(null);

  // A verified code (or saved recovery codes) publishes the session, and that alone opens the console.
  if (admin) return <Navigate to="/platform" replace />;

  function restart(message: string | null) {
    setStep(null);
    setFormError(message);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const parsed = parseForm(event.currentTarget);
    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), event.currentTarget);
      return;
    }
    clear();
    setEmail(parsed.data.email);
    setBusy(true);
    try {
      const result = await platformLogin(parsed.data);
      // Ruling M10-b: an admin with no authenticator enrols now. The secret is fetched here, once, not on mount.
      setStep(result.status === 'MFA_REQUIRED'
        ? { kind: 'verify', mfaToken: result.mfaToken }
        : { kind: 'enroll', mfaToken: result.mfaToken, ...(await platformEnrollStart(result.mfaToken)) });
    } catch (error) {
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <span><BrandMark /><span className="sr-only">{t('common:app.name')}</span></span>
        <PlatformLanguageToggle />
      </div>
      {step ? (
        <PlatformMfa step={step} onRestart={restart} />
      ) : (
        <>
          <div className="space-y-1">
            <h1 className="text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('platform:login.title')}</h1>
            <p className="text-sm text-ink-muted">{t('platform:login.subtitle')}</p>
          </div>
          {formError && <Alert>{formError}</Alert>}
          <form onSubmit={(e) => void onSubmit(e)} {...formProps} noValidate className="space-y-4">
            <Field id="email" label={t('platform:login.email')} error={fieldErrors['email']} required>
              <Input name="email" type="email" autoComplete="username" autoCapitalize="none" defaultValue={email} ltr />
            </Field>
            <Field id="password" label={t('platform:login.password')} error={fieldErrors['password']} required>
              <PasswordInput name="password" autoComplete="current-password" />
            </Field>
            <Button type="submit" loading={busy} className="w-full">{t('platform:login.submit')}</Button>
          </form>
        </>
      )}
    </main>
  );
}
