import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ERROR_CODES, resetPasswordSchema } from '@raseed/shared';
import { ApiError } from '../api/client';
import { publicApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AuthScreen } from '../components/AuthScreen';
import { isolateName } from '../components/isolateName';
import { SignOutButton } from '../components/SignOutButton';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { useFormErrors } from '../components/ui/formValidation';
import { PasswordInput } from '../components/ui/PasswordInput';
import { PasswordRule } from '../components/ui/PasswordRule';
import { useDirtyForm } from '../pwa/dirtyForm';

type Stage = 'form' | 'done' | 'invalid';

/**
 * M8 Task 12: sets a new password from the emailed link (/reset-password?token=...). The token is read once
 * into state and the URL is replaced at once, so it does not stay in the address bar or the history entry.
 * A dead or missing link, and a 400 RESET_LINK_INVALID, end in the same screen: ask for a new one.
 * D-212: the link sets one user's password while the browser may be signed in as another (a manager who opens a new
 * user's invite). /login sends a signed-in browser home, so the last screen then offers signing out, not "Log in".
 * M27 (D-198, plan ruling 7): an invite is the same link with `&invite=1`; the page then reads "Set your password".
 */
export function ResetPassword() {
  const { t } = useTranslation(['auth', 'common']);
  const { forError, forIssues } = useErrorText();
  const navigate = useNavigate();
  const { session, restoring } = useAuth();
  const [params] = useSearchParams();
  const [token] = useState(() => params.get('token') ?? '');
  const [invite] = useState(() => params.get('invite') === '1');
  const title = invite ? t('auth:resetPassword.inviteTitle') : t('auth:resetPassword.title');
  const [stage, setStage] = useState<Stage>(token ? 'form' : 'invalid');
  const [length, setLength] = useState(0);
  const parseForm = (element: HTMLFormElement) => {
    const data = new FormData(element);
    const newPassword = String(data.get('newPassword') ?? '');
    const parsed = resetPasswordSchema.safeParse({ token, newPassword });
    const found: Record<string, string> = parsed.success ? {} : forIssues(parsed.error.issues);
    if (newPassword !== String(data.get('confirmPassword') ?? '')) found['confirmPassword'] = t('auth:resetPassword.mismatch');
    return { parsed, found };
  };
  const { errors: fieldErrors, refuse, clear, formProps } = useFormErrors((element) => parseForm(element).found);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // M21 Task 8: the token lives in this state only (the URL drops it), so a reload would kill the emailed link:
  // a waiting update holds until the next navigation, typed or not.
  useDirtyForm(stage !== 'invalid');

  useEffect(() => {
    if (params.has('token')) void navigate('/reset-password', { replace: true });
  }, [params, navigate]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const { parsed, found } = parseForm(event.currentTarget);
    // A malformed token (hand-edited link) is a dead link, not a field the user can fix.
    if (found['token']) { setStage('invalid'); return; }
    if (!parsed.success || Object.keys(found).length > 0) { refuse(found, event.currentTarget); return; }
    clear();

    setBusy(true);
    try {
      await publicApi.resetPassword(parsed.data);
      setStage('done');
    } catch (error) {
      if (error instanceof ApiError && error.code === ERROR_CODES.RESET_LINK_INVALID) setStage('invalid');
      else setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  const loginLink = (
    <Link to="/login" className="font-semibold text-brand-700 underline">{t('auth:resetPassword.login')}</Link>
  );

  if (stage === 'done') {
    const signOut = (
      <SignOutButton label={t('auth:resetPassword.signOut')} onSignedOut={() => void navigate('/login', { replace: true })} />
    );
    // While the session restores, neither way on is known to be right yet.
    const next = session ? signOut : loginLink;
    return (
      <AuthScreen
        title={title}
        alerts={session && <Alert tone="warning">{isolateName(t, 'auth:resetPassword.otherSession', session.user.name)}</Alert>}
        footer={restoring ? null : next}
      >
        <p role="status" className="text-sm leading-relaxed">{t(invite ? 'auth:resetPassword.inviteDone' : 'auth:resetPassword.done')}</p>
      </AuthScreen>
    );
  }
  if (stage === 'invalid') {
    return (
      <AuthScreen
        title={title}
        alerts={<Alert>{t('auth:resetPassword.linkInvalid')}</Alert>}
        footer={<Link to="/forgot-password" className="font-semibold text-brand-700 underline">{t('auth:resetPassword.askNew')}</Link>}
      >
        {null}
      </AuthScreen>
    );
  }

  return (
    <AuthScreen
      title={title}
      alerts={formError ? <Alert>{formError}</Alert> : undefined}
      footer={loginLink}
    >
      <form onSubmit={(e) => void onSubmit(e)} {...formProps} noValidate className="space-y-4">
        <Field id="newPassword" label={t('auth:resetPassword.new')} hint={<PasswordRule length={length}>{t('auth:resetPassword.hint')}</PasswordRule>} error={fieldErrors['newPassword']} required>
          <PasswordInput name="newPassword" autoComplete="new-password" onChange={(e) => setLength(e.target.value.length)} />
        </Field>
        <Field id="confirmPassword" label={t('auth:resetPassword.confirm')} error={fieldErrors['confirmPassword']} required>
          <PasswordInput name="confirmPassword" autoComplete="new-password" />
        </Field>
        <Button type="submit" loading={busy} className="w-full">{t('auth:resetPassword.submit')}</Button>
      </form>
    </AuthScreen>
  );
}
