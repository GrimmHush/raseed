import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { ERROR_CODES, signupSchema } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AuthScreen } from '../components/AuthScreen';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';

export function Signup() {
  const { t, i18n } = useTranslation(['auth', 'common']);
  const { signup, loading } = useAuth();
  const { forError, forIssues } = useErrorText();
  const navigate = useNavigate();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const form = new FormData(event.currentTarget);
    // The same schema the API enforces, so obvious mistakes cost no round trip
    // and the rules cannot drift between client and server.
    const parsed = signupSchema.safeParse({
      companyName: form.get('companyName'),
      name: form.get('name'),
      email: String(form.get('email') ?? '') || undefined,
      password: form.get('password'),
      // The language on screen, so an English user is not flipped to the server's Arabic default.
      locale: i18n.language,
    });

    if (!parsed.success) {
      setFieldErrors(forIssues(parsed.error.issues));
      return;
    }

    setFieldErrors({});
    try {
      await signup(parsed.data);
      void navigate('/', { replace: true }); // BrowserRouter: sync at runtime, typed void | Promise<void>
    } catch (error) {
      // D-095: a throwaway domain is about the email field alone, so its text sits under that field.
      if (error instanceof ApiError && error.code === ERROR_CODES.DISPOSABLE_EMAIL) {
        setFieldErrors({ email: forError(error) });
        return;
      }
      setFormError(forError(error));
    }
  }

  return (
    <AuthScreen
      title={t('auth:signup.title')}
      subtitle={t('auth:signup.subtitle')}
      alerts={formError && <Alert>{formError}</Alert>}
      footer={
        <>
          {t('auth:signup.haveAccount')}{' '}
          <Link to="/login" className="font-semibold text-brand-700 underline">{t('auth:signup.login')}</Link>
        </>
      }
    >
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-4">
        <Field id="companyName" label={t('auth:signup.companyName')} error={fieldErrors['companyName']}>
          <Input name="companyName" autoComplete="organization" required />
        </Field>
        <Field id="name" label={t('auth:signup.name')} error={fieldErrors['name']}>
          <Input name="name" autoComplete="name" required />
        </Field>
        <Field id="email" label={t('auth:signup.email')} error={fieldErrors['email']}>
          <Input name="email" type="email" inputMode="email" autoComplete="email" ltr />
        </Field>
        <Field id="password" label={t('auth:signup.password')} hint={t('auth:signup.passwordHint')} error={fieldErrors['password']}>
          <Input name="password" type="password" autoComplete="new-password" required />
        </Field>

        <Button type="submit" loading={loading} className="w-full">
          {t('auth:signup.submit')}
        </Button>
      </form>
    </AuthScreen>
  );
}
