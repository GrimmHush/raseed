import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ERROR_CODES, changePasswordSchema } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AuthScreen } from '../components/AuthScreen';
import { MfaSettings } from '../components/MfaSettings';
import { SignOutButton } from '../components/SignOutButton';
import { AppShell } from '../components/shell/AppShell';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Field } from '../components/ui/Field';
import { useFormErrors } from '../components/ui/formValidation';
import { PasswordInput } from '../components/ui/PasswordInput';
import { PasswordRule } from '../components/ui/PasswordRule';
import { useToast } from '../components/ui/LiveAnnouncer';
import { PageHeader } from '../components/ui/PageHeader';
import { Page } from '../components/ui/Page';

/**
 * M8 Task 10: the signed-in user's own password change, at /account/password.
 *
 * - Forced (the session's `mustChangePassword`, a temporary password from MANAGEMENT): every other screen
 *   redirects here (RequireAuth), so it is a frame of its own with no navigation, only the language toggle
 *   and sign-out, both of which the server still allows.
 * - Chosen (the top bar's link): the same form inside the app frame, with the two-step sign-in card below it
 *   (M14, D-110; not in the forced frame, where the server refuses /me/mfa).
 *
 * Success answers like login: the new token is taken as the session (other devices are signed out, R10),
 * and the user goes home. The sync engine, held back while the flag was set, starts again (OfflineProvider).
 */
export function ChangePassword() {
  const { t } = useTranslation(['auth', 'common']);
  const { session, offline } = useAuth();
  const forced = session?.user.mustChangePassword === true;

  const form = <ChangePasswordForm forced={forced} offline={offline} />;

  if (forced) {
    return (
      <AuthScreen
        title={t('auth:changePassword.titleForced')}
        subtitle={t('auth:changePassword.forcedBody')}
        footer={<SignOutButton />}
      >
        {form}
      </AuthScreen>
    );
  }
  return (
    <AppShell>
      <Page width="form">
        <PageHeader title={t('auth:changePassword.title')} subtitle={t('auth:changePassword.signsOut')} />
        <Card>{form}</Card>
        {/* M14 (O1, D-110): the account page also holds the user's own two-step sign-in, for every role. */}
        <MfaSettings />
      </Page>
    </AppShell>
  );
}

function ChangePasswordForm({ forced, offline }: { forced: boolean; offline: boolean }) {
  const { t } = useTranslation(['auth', 'common']);
  const { acceptSession } = useAuth();
  const api = useApi();
  const navigate = useNavigate();
  const toast = useToast();
  const { forError, forIssues } = useErrorText();
  const [length, setLength] = useState(0);
  const parseForm = (element: HTMLFormElement) => {
    const data = new FormData(element);
    const newPassword = String(data.get('newPassword') ?? '');
    const parsed = changePasswordSchema.safeParse({ currentPassword: String(data.get('currentPassword') ?? ''), newPassword });
    const found: Record<string, string> = parsed.success ? {} : forIssues(parsed.error.issues);
    // The schema's "must differ" refinement carries no error code: it gets its own sentence.
    if (parsed.error?.issues.some((issue) => issue.path[0] === 'newPassword' && issue.code === 'custom')) {
      found['newPassword'] = t('auth:changePassword.sameAsCurrent');
    }
    if (newPassword !== String(data.get('confirmPassword') ?? '')) found['confirmPassword'] = t('auth:changePassword.mismatch');
    return { parsed, found };
  };
  const { errors: fieldErrors, refuse, clear, formProps } = useFormErrors((element) => parseForm(element).found);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const element = event.currentTarget;
    const { parsed, found } = parseForm(element);
    if (!parsed.success || Object.keys(found).length > 0) { refuse(found, element); return; }
    clear();

    setBusy(true);
    try {
      const next = await api.changePassword(parsed.data);
      acceptSession(next);
      toast(t('auth:changePassword.done'));
      void navigate('/', { replace: true });
    } catch (error) {
      // A 401 that is the form's answer, not an expired session (authedFetch refreshes UNAUTHENTICATED only).
      if (error instanceof ApiError && error.code === ERROR_CODES.WRONG_CURRENT_PASSWORD) {
        refuse({ currentPassword: forError(error) }, element);
      } else {
        setFormError(forError(error));
      }
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} {...formProps} noValidate className="space-y-5">
      {offline && <Alert tone="warning">{t('auth:changePassword.offline')}</Alert>}
      {formError && <Alert>{formError}</Alert>}
      <Field
        id="currentPassword"
        label={forced ? t('auth:changePassword.currentForced') : t('auth:changePassword.current')}
        error={fieldErrors['currentPassword']}
        required
        unmarked
      >
        <PasswordInput name="currentPassword" autoComplete="current-password" />
      </Field>
      <Field id="newPassword" label={t('auth:changePassword.new')} hint={<PasswordRule length={length}>{t('auth:changePassword.newHint')}</PasswordRule>} error={fieldErrors['newPassword']} required unmarked>
        <PasswordInput name="newPassword" autoComplete="new-password" onChange={(e) => setLength(e.target.value.length)} />
      </Field>
      <Field id="confirmPassword" label={t('auth:changePassword.confirm')} error={fieldErrors['confirmPassword']} required unmarked>
        <PasswordInput name="confirmPassword" autoComplete="new-password" />
      </Field>
      {/* Not disabled offline: the submit goes through authedFetch, which reconnects first. The sync engine
          (held back while flagged) is not there to do it, and the browser's online event may never come. */}
      <Button type="submit" loading={busy} className="min-h-11 w-full">
        {t('auth:changePassword.submit')}
      </Button>
    </form>
  );
}
