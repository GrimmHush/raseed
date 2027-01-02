import { Suspense, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ERROR_CODES, loginSchema, mfaRequiredDetailsSchema } from '@raseed/shared';
import { ApiError, NETWORK_ERROR, isGatewayError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AUTH_LINK, AuthScreen } from '../components/AuthScreen';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { useFormErrors } from '../components/ui/formValidation';
import { PasswordInput } from '../components/ui/PasswordInput';
import { isolateValues } from '../components/isolateName';
import { lazyRoute } from '../lazyRoute';
import { useTypedForm } from '../pwa/dirtyForm';
import { HomeGate, Splash } from './HomeGate';

// Its own chunk: only an account with two-step sign-in needs it, and only after the password (the JS budget, D-215). Not a route: see CHUNK_RELOAD_KEY.
const LoginMfaStep = lazyRoute(() => import('./LoginMfaStep'), 'LoginMfaStep', { clearsFlag: false });

// deviceId belongs to the provider, not the form: the user never types it.
const loginFormSchema = loginSchema.omit({ deviceId: true });

// M14-c: the hint's example number, isolated LTR so the Arabic sentence does not move its `+` to the end.
const PHONE_EXAMPLE_NUMBER = '+254712345678';
const PHONE_EXAMPLE = <bdi dir="ltr" /* logical-css-ignore: a phone number is direction-fixed content */>{PHONE_EXAMPLE_NUMBER}</bdi>;
/** A phone number from its first character: a plus or a digit, and no letter or @ after it. */
const LOOKS_LIKE_PHONE = /^\s*[+\d][\d\s()-]*$/;

export function Login() {
  const { t } = useTranslation(['auth', 'common']);
  const { login, loading, notice, session, restoring } = useAuth();
  const { forCode, forError, forIssues } = useErrorText();
  const navigate = useNavigate();
  const parseForm = (element: HTMLFormElement) => {
    const form = new FormData(element);
    return loginFormSchema.safeParse({ identifier: form.get('identifier'), password: form.get('password') });
  };
  const { errors: fieldErrors, refuse, clear, formProps } = useFormErrors((element) => {
    const parsed = parseForm(element);
    return parsed.success ? {} : forIssues(parsed.error.issues);
  });
  const [formError, setFormError] = useState<string | null>(null);
  // Audit 07: a sign-in that could not reach the server. Had this device signed in online before, the boot
  // would have opened offline mode from its snapshot instead of this page: say what it takes.
  const [unreachable, setUnreachable] = useState(false);
  // M14 (O1, D-110): the password was right and the account has two-step sign-in. The challenge lives in this
  // component's state only (never the URL or storage) and is single-use, valid for 5 minutes.
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  // Kept across the code step, so "Back" or an expired challenge returns to a form that still has it (not the password).
  const [identifier, setIdentifier] = useState('');
  // M33: the hint about the country code comes to the person typing a number, and is not in the way of an email.
  const [phoneTyped, setPhoneTyped] = useState(false);
  // M21 Task 8: typed input, or the code step (its challenge lives in this state only), holds a waiting update.
  const markTyped = useTypedForm(mfaToken !== null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setUnreachable(false);

    const element = event.currentTarget;
    setIdentifier(String(new FormData(element).get('identifier') ?? ''));
    const parsed = parseForm(element);

    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), element);
      return;
    }

    clear();
    void HomeGate.preload().catch(() => undefined); // most sign-ins open on it, and the answer takes as long
    try {
      await login(parsed.data);
      void navigate('/', { replace: true }); // the data router's navigate returns a promise; nothing waits on it
    } catch (error) {
      const challenge = error instanceof ApiError && error.code === ERROR_CODES.MFA_REQUIRED
        ? mfaRequiredDetailsSchema.safeParse(error.details)
        : null;
      if (challenge?.success) {
        setMfaToken(challenge.data.mfaToken);
        return;
      }
      setFormError(forError(error));
      // Final review I3: a proxy's 502/503/504 is the API not being there, as NETWORK is the network not being there.
      // SERVER_BUSY is the API itself, short of time: nothing about working offline helps.
      const code = error instanceof ApiError ? error.code : null;
      setUnreachable(code === NETWORK_ERROR || (isGatewayError(error) && code !== ERROR_CODES.SERVER_BUSY));
    }
  }

  // The installed app starts here (start_url), so a signed-in user must not see the form while the session restores.
  if (restoring) return <Splash />;
  if (session) return <Navigate to="/" replace />;

  if (mfaToken) {
    return (
      <Suspense fallback={<Splash />}>
        <LoginMfaStep
          mfaToken={mfaToken}
          onRestart={(message) => {
            // An expired or spent challenge: back to the password, saying why (MFA_TOKEN_INVALID), or a plain "Back".
            setMfaToken(null);
            setFormError(message);
          }}
        />
      </Suspense>
    );
  }

  return (
    <AuthScreen
      title={t('auth:login.title')}
      subtitle={t('auth:login.subtitle')}
      alerts={
        <>
          {/* Expected outcome of signing in on another device, so a notice, not an error. */}
          {notice && <Alert tone="warning">{forCode(notice)}</Alert>}
          {formError && <Alert>{formError}</Alert>}
          {unreachable && <p className="text-sm text-ink-muted" data-testid="login-offline-first-use">{t('auth:login.offlineFirstUse')}</p>}
        </>
      }
      footer={
        <>
          {t('auth:login.noAccount')}{' '}
          <Link to="/signup" className={AUTH_LINK}>{t('auth:login.signup')}</Link>
        </>
      }
    >
      <form onSubmit={(e) => void onSubmit(e)} {...formProps} onInput={markTyped} noValidate className="space-y-5">
        {/* Email or a phone number (normalised to E.164 by the shared schema, M14-c): both read LTR. */}
        <Field id="identifier" label={t('auth:login.identifier')} hint={phoneTyped && isolateValues(t, 'auth:login.identifierHint', { example: PHONE_EXAMPLE })} error={fieldErrors['identifier']} required unmarked>
          <Input name="identifier" autoComplete="username" autoCapitalize="none" defaultValue={identifier} onChange={(event) => setPhoneTyped(LOOKS_LIKE_PHONE.test(event.target.value))} ltr />
        </Field>
        <Field
          id="password"
          label={t('auth:login.password')}
          error={fieldErrors['password']}
          required
          unmarked
        >
          <PasswordInput name="password" autoComplete="current-password" />
        </Field>
        {/* Under the field, the owner's choice (M33): close to it, and 44px tall for a thumb. */}
        <p className="!mt-1">
          <Link to="/forgot-password" className={`inline-flex min-h-11 items-center text-sm ${AUTH_LINK}`}>{t('auth:login.forgot')}</Link>
        </p>

        <Button type="submit" loading={loading} size="lg" className="w-full">
          {t('auth:login.submit')}
        </Button>
      </form>
    </AuthScreen>
  );
}
