import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { loginSchema } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AuthScreen } from '../components/AuthScreen';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { Splash } from './HomeGate';

// deviceId belongs to the provider, not the form: the user never types it.
const loginFormSchema = loginSchema.omit({ deviceId: true });

export function Login() {
  const { t } = useTranslation(['auth', 'common']);
  const { login, loading, notice, session, restoring } = useAuth();
  const { forCode, forError, forIssues } = useErrorText();
  const navigate = useNavigate();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const form = new FormData(event.currentTarget);
    const parsed = loginFormSchema.safeParse({
      identifier: form.get('identifier'),
      password: form.get('password'),
    });

    if (!parsed.success) {
      setFieldErrors(forIssues(parsed.error.issues));
      return;
    }

    setFieldErrors({});
    try {
      await login(parsed.data);
      void navigate('/', { replace: true }); // BrowserRouter: sync at runtime, typed void | Promise<void>
    } catch (error) {
      setFormError(forError(error));
    }
  }

  // The installed app starts here (start_url), so a signed-in user must not see the form while the session restores.
  if (restoring) return <Splash />;
  if (session) return <Navigate to="/" replace />;

  return (
    <AuthScreen
      title={t('auth:login.title')}
      alerts={
        <>
          {/* Expected outcome of signing in on another device, so a notice, not an error. */}
          {notice && <Alert tone="warning">{forCode(notice)}</Alert>}
          {formError && <Alert>{formError}</Alert>}
        </>
      }
      footer={
        <>
          {t('auth:login.noAccount')}{' '}
          <Link to="/signup" className="font-semibold text-brand-700 underline">{t('auth:login.signup')}</Link>
        </>
      }
    >
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
        {/* Email or an E.164 phone number: both read LTR. */}
        <Field id="identifier" label={t('auth:login.identifier')} error={fieldErrors['identifier']}>
          <Input name="identifier" autoComplete="username" autoCapitalize="none" ltr required />
        </Field>
        <Field id="password" label={t('auth:login.password')} error={fieldErrors['password']}>
          <Input name="password" type="password" autoComplete="current-password" required />
        </Field>

        <p className="text-sm">
          <Link to="/forgot-password" className="font-semibold text-brand-700 underline">{t('auth:login.forgot')}</Link>
        </p>

        <Button type="submit" loading={loading} className="w-full">
          {t('auth:login.submit')}
        </Button>
      </form>
    </AuthScreen>
  );
}
