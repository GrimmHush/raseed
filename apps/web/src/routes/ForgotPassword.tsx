import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { forgotPasswordSchema } from '@raseed/shared';
import { publicApi } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { AUTH_LINK, AuthScreen } from '../components/AuthScreen';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { useFormErrors } from '../components/ui/formValidation';
import { useTypedForm } from '../pwa/dirtyForm';

/**
 * M8 Task 12: asks for a reset link by email. The server answers 202 whatever the email is (no account
 * enumeration), so the confirmation is the same every time; only a failure (throttle, network) shows an error.
 */
export function ForgotPassword() {
  const { t } = useTranslation(['auth', 'common']);
  const { forError, forIssues } = useErrorText();
  const parseForm = (element: HTMLFormElement) => forgotPasswordSchema.safeParse({ email: new FormData(element).get('email') });
  const { errors, refuse, clear, formProps } = useFormErrors((element) => {
    const parsed = parseForm(element);
    return parsed.success ? {} : forIssues(parsed.error.issues);
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  // M21 Task 8: typed input (and then the "sent" note) holds a waiting update until the next navigation.
  const markTyped = useTypedForm();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const parsed = parseForm(event.currentTarget);
    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), event.currentTarget);
      return;
    }
    clear();
    setBusy(true);
    try {
      await publicApi.forgotPassword(parsed.data);
      setSent(true);
    } catch (error) {
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link to="/login" className={AUTH_LINK}>{t('auth:forgotPassword.back')}</Link>
  );

  return (
    <AuthScreen
      title={t('auth:forgotPassword.title')}
      subtitle={sent ? undefined : t('auth:forgotPassword.subtitle')}
      alerts={formError ? <Alert>{formError}</Alert> : undefined}
      footer={back}
    >
      {sent ? (
        <p role="status" className="text-sm leading-relaxed">{t('auth:forgotPassword.sent')}</p>
      ) : (
        <form onSubmit={(e) => void onSubmit(e)} {...formProps} onInput={markTyped} noValidate className="space-y-5">
          <Field id="email" label={t('auth:forgotPassword.email')} error={errors['email']} required unmarked>
            <Input name="email" type="email" autoComplete="email" autoCapitalize="none" ltr />
          </Field>
          <Button type="submit" loading={busy} size="lg" className="w-full">{t('auth:forgotPassword.submit')}</Button>
        </form>
      )}
    </AuthScreen>
  );
}
