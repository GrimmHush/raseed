import { useEffect, useRef, useState, type FocusEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { ERROR_CODES, SIGNUP_SOURCES, signupSchema } from '@raseed/shared';
import { ApiError } from '../api/client';
import { fetchCurrentTerms } from '../api/legalTerms';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AuthScreen } from '../components/AuthScreen';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { ErrorSummary } from '../components/ui/ErrorSummary';
import { blurIntoSubmit, blurUpdate, useChangedFields } from '../components/ui/formValidation';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { SelectField } from '../components/ui/SelectField';
import { useTypedForm } from '../pwa/dirtyForm';

/** The Terms version the checkbox names: one version covers the Terms of Service and the Privacy Policy (M17c). */
interface ShownVersions {
  terms: string;
  privacy: string;
}

/**
 * M17c Task 3: how long submit waits for the Terms version read before it gives up waiting. A read that hangs must not
 * leave a dead button; if a version was missed, the server's TERMS_NOT_ACCEPTED brings the box back (onSubmit).
 */
export const TERMS_READ_WAIT_MS = 5_000;

/** The fields whose blur is checked (their `name`, which is also their id). */
const BLUR_FIELDS = ['companyName', 'name', 'email', 'password'];

export function Signup() {
  const { t, i18n } = useTranslation(['auth', 'common']);
  const { signup, loading } = useAuth();
  const { forCode, forError, forIssues } = useErrorText();
  const navigate = useNavigate();
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  // M16-g (O2), M17c (T1, C3): the latest published Terms version (`GET /legal/terms/current/meta`). Null while none is
  // published, or while it cannot be read: no checkbox is rendered and nothing is sent (the server then refuses a
  // signup it needs acceptance for with TERMS_NOT_ACCEPTED, shown on the form).
  const [legalVersions, setLegalVersions] = useState<ShownVersions | null>(null);
  // M17c Task 3: submit waits for that read to settle (answered or failed), so a form is not sent without its box
  // because it was quicker than the read (Task 1 concern 9).
  const [termsSettled, setTermsSettled] = useState(false);
  // Fix round 1 (M2): one submit at a time, the TERMS_NOT_ACCEPTED re-ask included (`loading` clears when signup()
  // returns). The ref closes the gap before the state lands; the state drives the button.
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  // M21 Task 8: typed input holds a waiting update until the next navigation.
  const markTyped = useTypedForm();
  // M22 Task 2: blur checks only a field edited since its last check; a failed submit shows the summary and focuses it.
  const { markChanged, takeChanged, clear: clearChanged } = useChangedFields<string>();
  const [summaryShown, setSummaryShown] = useState(false);
  const [submitCount, setSubmitCount] = useState(0);
  useEffect(() => {
    let live = true;
    const giveUp = setTimeout(() => {
      if (live) setTermsSettled(true);
    }, TERMS_READ_WAIT_MS);
    fetchCurrentTerms().then(
      (current) => {
        if (!live) return;
        setLegalVersions(current ? { terms: current.version, privacy: current.version } : null);
        setTermsSettled(true);
      },
      () => {
        if (live) setTermsSettled(true);
      },
    );
    return () => {
      live = false;
      clearTimeout(giveUp);
    };
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await submit(event.currentTarget);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  /** Field errors from a submit: shown, summarised, and the summary takes focus. */
  function failWith(errors: Record<string, string>) {
    setFieldErrors(errors);
    setSummaryShown(true);
    setSubmitCount((n) => n + 1);
  }

  /** The one parse both submit and blur run, so a blur says what submit would. */
  function parseForm(formElement: HTMLFormElement) {
    const form = new FormData(formElement);
    // The same schema the API enforces, so obvious mistakes cost no round trip
    // and the rules cannot drift between client and server.
    const parsed = signupSchema.safeParse({
      companyName: form.get('companyName'),
      name: form.get('name'),
      email: String(form.get('email') ?? '') || undefined,
      password: form.get('password'),
      // M26: optional; the empty option sends nothing.
      signupSource: String(form.get('signupSource') ?? '') || undefined,
      // The language on screen, so an English user is not flipped to the server's Arabic default.
      locale: i18n.language,
      // M16-g: only while versions are published; the API ignores these otherwise.
      ...(legalVersions
        ? { acceptTerms: form.get('acceptTerms') === 'on', termsVersion: legalVersions.terms, privacyVersion: legalVersions.privacy }
        : {}),
    });
    return { parsed, form };
  }

  function onBlur(event: FocusEvent<HTMLFormElement>) {
    if (blurIntoSubmit(event)) return;
    const field = (event.target as HTMLElement & { name?: string }).name ?? '';
    // Only a field edited since its last check: tabbing past an untouched one says nothing, and a server error
    // (DISPOSABLE_EMAIL) stays until the user changes that field.
    if (!BLUR_FIELDS.includes(field) || !takeChanged(field)) return;
    const { parsed } = parseForm(event.currentTarget);
    const fresh = parsed.success ? {} : forIssues(parsed.error.issues);
    setFieldErrors((current) => blurUpdate(current, field, fresh));
  }

  async function submit(formElement: HTMLFormElement) {
    setFormError(null);

    clearChanged();
    setSummaryShown(false);
    const { parsed, form } = parseForm(formElement);

    // An unticked box is refused here as the API would (422 TERMS_NOT_ACCEPTED), beside any other field's problem.
    const termsError: Record<string, string> =
      legalVersions && form.get('acceptTerms') !== 'on' ? { acceptTerms: forCode(ERROR_CODES.TERMS_NOT_ACCEPTED) } : {};
    if (!parsed.success || 'acceptTerms' in termsError) {
      failWith({ ...(parsed.success ? {} : forIssues(parsed.error.issues)), ...termsError });
      return;
    }

    setFieldErrors({});
    try {
      await signup(parsed.data);
      void navigate('/', { replace: true }); // the data router's navigate returns a promise; nothing waits on it
    } catch (error) {
      // D-095: a throwaway domain is about the email field alone, so its text sits under that field.
      if (error instanceof ApiError && error.code === ERROR_CODES.DISPOSABLE_EMAIL) {
        failWith({ email: forError(error) });
        return;
      }
      // M16-g: a version published while the form was open, or one the first read missed (it failed, or the 60 s cache
      // answered before a publish). M17c Task 3: ask again past the browser cache and show that version's box, unticked
      // (keyed by version below), with the error under it. If there is still none to show, the error is the form's.
      if (error instanceof ApiError && error.code === ERROR_CODES.TERMS_NOT_ACCEPTED) {
        const fresh = await fetchCurrentTerms({ fresh: true }).catch(() => null);
        if (fresh) {
          setLegalVersions({ terms: fresh.version, privacy: fresh.version });
          failWith({ acceptTerms: forError(error) });
          return;
        }
      }
      setFormError(forError(error));
    }
  }

  // In form order, one entry per shown error; the field ids are the inputs' names.
  const summary = summaryShown
    ? ['companyName', 'name', 'email', 'password', 'acceptTerms'].flatMap((id) => {
        const message = fieldErrors[id];
        return message ? [{ fieldId: id, message }] : [];
      })
    : [];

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
      <form
        onSubmit={(e) => void onSubmit(e)}
        onInput={(e) => {
          markTyped();
          markChanged((e.target as HTMLInputElement).name);
        }}
        onBlur={onBlur}
        noValidate
        className="space-y-4"
      >
        <ErrorSummary id="signup-errors" errors={summary} focusKey={submitCount} />
        <Field id="companyName" label={t('auth:signup.companyName')} required error={fieldErrors['companyName']}>
          <Input name="companyName" autoComplete="organization" required />
        </Field>
        <Field id="name" label={t('auth:signup.name')} required error={fieldErrors['name']}>
          <Input name="name" autoComplete="name" required />
        </Field>
        <Field id="email" label={t('auth:signup.email')} required error={fieldErrors['email']}>
          <Input name="email" type="email" inputMode="email" autoComplete="email" ltr />
        </Field>
        <Field id="password" label={t('auth:signup.password')} required hint={t('auth:signup.passwordHint')} error={fieldErrors['password']}>
          <Input name="password" type="password" autoComplete="new-password" required />
        </Field>

        <SelectField id="signupSource" name="signupSource" label={t('auth:signup.source')} defaultValue="">
          <option value="">{t('auth:signup.sourceNone')}</option>
          {SIGNUP_SOURCES.map((s) => (
            <option key={s} value={s}>{t(`auth:signup.sources.${s}`)}</option>
          ))}
        </SelectField>

        {legalVersions && (
          <div key={legalVersions.terms} className="space-y-1.5">
            <label className="flex min-h-11 items-start gap-3 text-sm text-ink">
              <input
                id="acceptTerms"
                name="acceptTerms"
                type="checkbox"
                required
                aria-invalid={fieldErrors['acceptTerms'] ? true : undefined}
                aria-describedby={fieldErrors['acceptTerms'] ? 'acceptTerms-error' : undefined}
                className="mt-0.5 size-5 shrink-0"
              />
              <span>{t('auth:signup.acceptTerms', { terms: legalVersions.terms, privacy: legalVersions.privacy })}</span>
            </label>
            {/* A new tab, so what was typed here is kept. */}
            <a
              href={`/terms/${legalVersions.terms}`}
              target="_blank"
              rel="noopener noreferrer"
              className="ms-8 inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline"
            >
              {t('auth:signup.readTerms')}
            </a>
            {/* D-199: the Privacy Policy is Part B of the same version's body. */}
            <a
              href={`/terms/${legalVersions.privacy}#privacy`}
              target="_blank"
              rel="noopener noreferrer"
              className="ms-8 inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline"
            >
              {t('auth:signup.readPrivacy')}
            </a>
            {fieldErrors['acceptTerms'] && (
              <p id="acceptTerms-error" className="text-xs font-medium text-danger-700">{fieldErrors['acceptTerms']}</p>
            )}
          </div>
        )}

        {/* Fix round 1 (M3): why submit waits (at most TERMS_READ_WAIT_MS). */}
        {!termsSettled && (
          <p id="terms-loading" role="status" className="text-sm text-ink-muted">{t('auth:signup.termsLoading')}</p>
        )}
        <Button
          type="submit"
          loading={loading || submitting}
          disabled={!termsSettled}
          aria-describedby={termsSettled ? undefined : 'terms-loading'}
          className="w-full"
        >
          {t('auth:signup.submit')}
        </Button>
      </form>
    </AuthScreen>
  );
}
