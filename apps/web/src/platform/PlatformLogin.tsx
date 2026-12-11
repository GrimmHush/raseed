import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router-dom';
import { platformLoginSchema } from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { PlatformLanguageToggle } from './PlatformApp';
import { PlatformMfa, type MfaStep } from './PlatformMfa';
import { platformEnrollStart, platformLogin, usePlatformAdmin } from './platformClient';

export function PlatformLogin() {
  const { t } = useTranslation(['platform', 'common']);
  const { forError, forIssues } = useErrorText();
  const admin = usePlatformAdmin();
  // M10 gap 7: the password answers with a second step, never a session. Held here, in memory, like the token.
  const [step, setStep] = useState<MfaStep | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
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
    const form = new FormData(event.currentTarget);
    const parsed = platformLoginSchema.safeParse({ email: form.get('email'), password: form.get('password') });
    if (!parsed.success) {
      setFieldErrors(forIssues(parsed.error.issues));
      return;
    }
    setFieldErrors({});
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
        <span className="text-lg font-bold text-brand-700">{t('common:app.name')}</span>
        <PlatformLanguageToggle />
      </div>
      {step ? (
        <PlatformMfa step={step} onRestart={restart} />
      ) : (
        <>
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-slate-900">{t('platform:login.title')}</h1>
            <p className="text-sm text-slate-600">{t('platform:login.subtitle')}</p>
          </div>
          {formError && <Alert>{formError}</Alert>}
          <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
            <Field id="email" label={t('platform:login.email')} error={fieldErrors['email']}>
              <Input name="email" type="email" autoComplete="username" autoCapitalize="none" defaultValue={email} ltr required />
            </Field>
            <Field id="password" label={t('platform:login.password')} error={fieldErrors['password']}>
              <Input name="password" type="password" autoComplete="current-password" required />
            </Field>
            <Button type="submit" loading={busy} className="w-full">{t('platform:login.submit')}</Button>
          </form>
        </>
      )}
    </main>
  );
}
