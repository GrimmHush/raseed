import { useEffect, useId, useState, type ComponentProps, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ERROR_CODES,
  platformMfaEnrollConfirmSchema,
  platformMfaVerifySchema,
  type PlatformMfaEnrollConfirmResult,
  type PlatformMfaVerifyResult,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { useErrorText } from '../auth/formErrors';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { platformEnrollConfirm, platformVerify, setPlatformSession } from './platformClient';

/**
 * M10 gap 7: the second sign-in step, after the password. Everything here (the step token, the new secret, the
 * recovery codes) lives in component state only: never the URL, never storage. Unmounting forgets it.
 */
export type MfaStep =
  | { kind: 'verify'; mfaToken: string }
  | { kind: 'enroll'; mfaToken: string; otpauthUri: string; secret: string };

interface PlatformMfaProps {
  step: MfaStep;
  /** Back to the password step, with the message to show there (an expired step token), or none. */
  onRestart: (message: string | null) => void;
}

export function PlatformMfa({ step, onRestart }: PlatformMfaProps) {
  return step.kind === 'verify'
    ? <VerifyStep mfaToken={step.mfaToken} onRestart={onRestart} />
    : <EnrollStep mfaToken={step.mfaToken} otpauthUri={step.otpauthUri} secret={step.secret} onRestart={onRestart} />;
}

/**
 * A code form's submit: an expired step token sends the admin back to the password; a wrong code is shown and the
 * field is cleared for the next one; anything else (RATE_LIMITED among them) is shown and the step stays.
 */
function useCodeForm(onRestart: PlatformMfaProps['onRestart']) {
  const { forError } = useErrorText();
  const [value, setValue] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(send: () => Promise<unknown>) {
    setFormError(null);
    setFieldError(undefined);
    setBusy(true);
    try {
      await send();
    } catch (error) {
      if (error instanceof ApiError && error.code === ERROR_CODES.MFA_TOKEN_INVALID) {
        onRestart(forError(error));
        return;
      }
      if (error instanceof ApiError && error.code === ERROR_CODES.MFA_INVALID_CODE) setValue('');
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  return { value, setValue, fieldError, setFieldError, formError, busy, submit };
}

/** The six-digit field. `one-time-code` lets a phone offer the code from the authenticator. Field wires the rest. */
function CodeInput({ value, onChange, ...wired }: { value: string; onChange: (v: string) => void } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>) {
  return (
    <Input
      {...wired}
      name="code"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={16}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoFocus
      ltr
    />
  );
}

function VerifyStep({ mfaToken, onRestart }: { mfaToken: string; onRestart: PlatformMfaProps['onRestart'] }) {
  const { t } = useTranslation('platform');
  const { forIssues } = useErrorText();
  const form = useCodeForm(onRestart);
  const [useRecovery, setUseRecovery] = useState(false);
  const [spent, setSpent] = useState<PlatformMfaVerifyResult | null>(null);

  if (spent?.recoveryCodesRemaining !== undefined) {
    return <RecoveryCodeSpent remaining={spent.recoveryCodesRemaining} onContinue={() => setPlatformSession(spent.accessToken, spent.admin)} />;
  }

  function toggle() {
    setUseRecovery((v) => !v);
    form.setValue('');
    form.setFieldError(undefined);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = platformMfaVerifySchema.safeParse(
      useRecovery ? { mfaToken, recoveryCode: form.value } : { mfaToken, code: form.value },
    );
    if (!parsed.success) {
      form.setFieldError(Object.values(forIssues(parsed.error.issues))[0]);
      return;
    }
    const input = parsed.data;
    void form.submit(async () => {
      const result = await platformVerify(
        input.recoveryCode !== undefined ? { mfaToken, recoveryCode: input.recoveryCode } : { mfaToken, code: input.code! },
      );
      // A recovery code: say how many are left before the console opens (runbook section 2). A code: open it now.
      if (result.recoveryCodesRemaining !== undefined) setSpent(result);
      else setPlatformSession(result.accessToken, result.admin);
    });
  }

  return (
    <>
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">{t('mfa.verify.title')}</h1>
        <p className="text-sm text-slate-600">{t(useRecovery ? 'mfa.verify.recoverySubtitle' : 'mfa.verify.subtitle')}</p>
      </div>
      {form.formError && <Alert>{form.formError}</Alert>}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {useRecovery ? (
          <Field key="recovery" id="recoveryCode" label={t('mfa.verify.recoveryCode')} error={form.fieldError}>
            <Input
              name="recoveryCode"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={32}
              value={form.value}
              onChange={(e) => form.setValue(e.target.value)}
              autoFocus
              ltr
            />
          </Field>
        ) : (
          <Field key="code" id="code" label={t('mfa.verify.code')} error={form.fieldError}>
            <CodeInput value={form.value} onChange={form.setValue} />
          </Field>
        )}
        <Button type="submit" loading={form.busy} className="w-full">{t('mfa.verify.submit')}</Button>
      </form>
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="ghost" onClick={toggle}>{t(useRecovery ? 'mfa.verify.useCode' : 'mfa.verify.useRecovery')}</Button>
        <Button variant="ghost" onClick={() => onRestart(null)}>{t('mfa.back')}</Button>
      </div>
    </>
  );
}

/** At or below this many codes left, the notice advises a reset and a new enrolment (10 fresh codes). */
const FEW_RECOVERY_CODES = 3;

/** After a recovery-code sign-in (M10 final review I3): how many codes are left, then the console. */
function RecoveryCodeSpent({ remaining, onContinue }: { remaining: number; onContinue: () => void }) {
  const { t } = useTranslation('platform');
  return (
    <>
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">{t('mfa.recoveryUsed.title')}</h1>
        <p className="text-sm text-slate-600">{t('mfa.recoveryUsed.remaining', { count: remaining })}</p>
      </div>
      {remaining <= FEW_RECOVERY_CODES && <Alert tone="warning">{t('mfa.recoveryUsed.low')}</Alert>}
      <Button onClick={onContinue} className="w-full" autoFocus>{t('mfa.recoveryUsed.continue')}</Button>
    </>
  );
}

/** "ABCDEFGH…" as "ABCD EFGH …", for typing into an authenticator by hand. */
const groupsOfFour = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret;

/**
 * The QR as a PNG data URL (the CSP allows `img-src data:`). qrcode is loaded with import(), so it is its own chunk,
 * out of the main bundle (the service worker still precaches it). It is CommonJS: its API is the default export.
 */
async function qrDataUrl(text: string): Promise<string> {
  const { default: qrcode } = await import('qrcode');
  return qrcode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 1, width: 192 });
}

interface EnrollStepProps {
  mfaToken: string;
  otpauthUri: string;
  secret: string;
  onRestart: PlatformMfaProps['onRestart'];
}

function EnrollStep({ mfaToken, otpauthUri, secret, onRestart }: EnrollStepProps) {
  const { t } = useTranslation('platform');
  const { forIssues } = useErrorText();
  const form = useCodeForm(onRestart);
  const [qr, setQr] = useState<string | null>(null);
  const [enrolled, setEnrolled] = useState<PlatformMfaEnrollConfirmResult | null>(null);

  useEffect(() => {
    let live = true;
    // A failed encoder leaves the setup key, which works on its own.
    qrDataUrl(otpauthUri).then((src) => { if (live) setQr(src); }, () => undefined);
    return () => { live = false; };
  }, [otpauthUri]);

  if (enrolled) {
    return <RecoveryCodes codes={enrolled.recoveryCodes} onSaved={() => setPlatformSession(enrolled.accessToken, enrolled.admin)} />;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = platformMfaEnrollConfirmSchema.safeParse({ mfaToken, code: form.value });
    if (!parsed.success) {
      form.setFieldError(Object.values(forIssues(parsed.error.issues))[0]);
      return;
    }
    const { code } = parsed.data;
    void form.submit(async () => setEnrolled(await platformEnrollConfirm(mfaToken, code)));
  }

  return (
    <>
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900">{t('mfa.enroll.title')}</h1>
        <p className="text-sm text-slate-600">{t('mfa.enroll.subtitle')}</p>
      </div>
      <div className="flex flex-col items-center gap-3 rounded-card border border-slate-200 bg-white p-4">
        <div className="flex size-48 items-center justify-center">
          {qr && <img src={qr} alt={t('mfa.enroll.qrAlt')} width={192} height={192} />}
        </div>
        <dl className="space-y-1 text-center">
          <dt className="text-sm font-semibold text-ink-muted">{t('mfa.enroll.secret')}</dt>
          <dd>
            <code
              dir="ltr" // logical-css-ignore: a base32 key is direction-fixed content
              className="select-all break-all font-mono text-base text-slate-900">{groupsOfFour(secret)}</code>
          </dd>
        </dl>
      </div>
      {form.formError && <Alert>{form.formError}</Alert>}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Field id="code" label={t('mfa.enroll.code')} hint={t('mfa.enroll.codeHint')} error={form.fieldError}>
          <CodeInput value={form.value} onChange={form.setValue} />
        </Field>
        <Button type="submit" loading={form.busy} className="w-full">{t('mfa.enroll.submit')}</Button>
      </form>
      <Button variant="ghost" onClick={() => onRestart(null)}>{t('mfa.back')}</Button>
    </>
  );
}

/** Ruling M10-c: the 10 single-use recovery codes, shown this once. The console opens only after "I have saved them". */
function RecoveryCodes({ codes, onSaved }: { codes: string[]; onSaved: () => void }) {
  const { t } = useTranslation('platform');
  const headingId = useId();
  const [copied, setCopied] = useState(false);

  function copy() {
    // A browser that refuses the clipboard leaves the codes on screen to copy by hand.
    navigator.clipboard?.writeText(codes.join('\n')).then(() => setCopied(true), () => undefined);
  }

  return (
    <>
      <div className="space-y-1">
        <h1 id={headingId} className="text-2xl font-bold text-slate-900">{t('mfa.recovery.title')}</h1>
        <p className="text-sm text-slate-600">{t('mfa.recovery.subtitle')}</p>
      </div>
      <ol
        aria-labelledby={headingId}
        dir="ltr" // logical-css-ignore: recovery codes are direction-fixed content
        className="grid grid-cols-2 gap-2 rounded-card border border-slate-200 bg-white p-4 font-mono text-base text-slate-900">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={copy}>{t(copied ? 'mfa.recovery.copied' : 'mfa.recovery.copy')}</Button>
        <Button onClick={onSaved} className="flex-1">{t('mfa.recovery.saved')}</Button>
      </div>
    </>
  );
}
