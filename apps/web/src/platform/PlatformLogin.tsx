import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router-dom';
import { platformLoginSchema } from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { PlatformLanguageToggle } from './PlatformApp';
import { platformLogin, usePlatformAdmin } from './platformClient';

export function PlatformLogin() {
  const { t } = useTranslation(['platform', 'common']);
  const { forError, forIssues } = useErrorText();
  const navigate = useNavigate();
  const admin = usePlatformAdmin();
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  if (admin) return <Navigate to="/platform" replace />;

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
    setBusy(true);
    try {
      await platformLogin(parsed.data);
      void navigate('/platform', { replace: true });
    } catch (error) {
      setFormError(forError(error));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between">
        <span className="text-lg font-bold text-brand-700">{t('common:app.name')}</span>
        <PlatformLanguageToggle />
      </div>
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">{t('platform:login.title')}</h1>
        <p className="text-sm text-slate-600">{t('platform:login.subtitle')}</p>
      </div>
      {formError && <Alert>{formError}</Alert>}
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
        <Field id="email" label={t('platform:login.email')} error={fieldErrors['email']}>
          <Input name="email" type="email" autoComplete="username" autoCapitalize="none" ltr required />
        </Field>
        <Field id="password" label={t('platform:login.password')} error={fieldErrors['password']}>
          <Input name="password" type="password" autoComplete="current-password" required />
        </Field>
        <Button type="submit" loading={busy} className="w-full">{t('platform:login.submit')}</Button>
      </form>
    </main>
  );
}
