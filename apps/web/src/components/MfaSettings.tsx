import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import {
  ERROR_CODES, mfaDisableSchema, mfaEnrollConfirmSchema, mfaRecoveryCodesSchema, type MfaEnrollStartResult,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { useSubscription } from '../auth/useSubscription';
import { CodeInput, QrImage, RecoveryCodes, SetupKey, useCodeForm, useQrDataUrl } from './MfaParts';
import { MFA_SETTINGS_ANCHOR } from './MfaNudgeBanner';
import { useShellSettled } from './shell/useShellSettled';
import { Alert } from './ui/Alert';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Card } from './ui/Card';
import { Field } from './ui/Field';
import { PasswordInput } from './ui/PasswordInput';

type Phase =
  | { kind: 'idle' }
  | { kind: 'setup'; start: MfaEnrollStartResult }
  | { kind: 'codes'; codes: string[] }
  | { kind: 'regenerate' }
  | { kind: 'disable' };

/**
 * M14 (O1, D-110): the signed-in user's own two-step sign-in, a card on the account page for every role.
 *   off      "Set up" asks the server for a secret, shown as a QR (the platform's lazy qrcode chunk, an <img> data
 *            URL), with the grouped setup key and the otpauth link (text and a link) as the fallbacks. The current password and the first code turn it on, and the
 *            10 recovery codes are shown once, with a copy button, until "I have saved them".
 *   on       new recovery codes (a current code; the old ones stop working), or turning it off (password and code).
 * Hidden while the state is unknown (before /me answers, offline) and while a temporary password must be changed (the
 * server refuses /me/mfa then). The secret and the codes live in this component's state only.
 */
export function MfaSettings() {
  const { t } = useTranslation(['auth', 'common']);
  const { session, offline } = useAuth();
  const { mfaEnrolled, refetch } = useSubscription();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [notice, setNotice] = useState<string | null>(null);
  const { hash } = useLocation();
  const anchorRef = useRef<HTMLDivElement>(null);
  const shown = !!session && !session.user.mustChangePassword && !offline && mfaEnrolled != null;

  // The nudge links to `#two-step`: the router does not scroll to a hash, so the card does, once it is there.
  // M22 T15: not while the shell holds the page on a cold load (a hidden element does not scroll); once it shows.
  const pageShown = useShellSettled();
  useEffect(() => {
    if (shown && pageShown && hash === `#${MFA_SETTINGS_ANCHOR}`) anchorRef.current?.scrollIntoView?.({ block: 'start' });
  }, [shown, pageShown, hash]);

  if (!session || session.user.mustChangePassword || offline || (mfaEnrolled == null && phase.kind === 'idle')) return null;

  function done(message: string | null = null) {
    setPhase({ kind: 'idle' });
    setNotice(message);
    void refetch();
  }

  // Recovery codes on screen are only ever issued while it is on (after a confirm, or new codes).
  const on = mfaEnrolled === true || phase.kind === 'codes';
  let body;
  switch (phase.kind) {
    case 'setup':
      body = (
        <SetupForm
          start={phase.start}
          onCancel={() => done()}
          onEnrolled={(codes) => {
            setPhase({ kind: 'codes', codes });
            // It is on now: the badge (and the MANAGEMENT nudge) read /me.
            void refetch();
          }}
          onStale={done}
        />
      );
      break;
    case 'codes':
      body = (
        <RecoveryCodes
          heading="h3"
          codes={phase.codes}
          onSaved={() => done()}
          text={{
            title: t('auth:mfa.recovery.title'),
            subtitle: t('auth:mfa.recovery.subtitle'),
            copy: t('auth:mfa.recovery.copy'),
            copied: t('auth:mfa.recovery.copied'),
            saved: t('auth:mfa.recovery.saved'),
          }}
        />
      );
      break;
    case 'regenerate':
      body = <RegenerateForm onCancel={() => done()} onCodes={(codes) => setPhase({ kind: 'codes', codes })} onStale={done} />;
      break;
    case 'disable':
      body = <DisableForm onCancel={() => done()} onDisabled={() => done(t('auth:mfa.settings.turnedOff'))} onStale={done} />;
      break;
    default:
      body = mfaEnrolled
        ? <EnrolledActions onRegenerate={() => { setNotice(null); setPhase({ kind: 'regenerate' }); }} onDisable={() => { setNotice(null); setPhase({ kind: 'disable' }); }} />
        : <StartSetup onStarted={(start) => { setNotice(null); setPhase({ kind: 'setup', start }); }} />;
  }

  return (
    <div id={MFA_SETTINGS_ANCHOR} ref={anchorRef} data-testid="mfa-settings">
      <Card
        title={t('auth:mfa.settings.title')}
        actions={<Badge tone={on ? 'success' : 'neutral'}>{t(on ? 'auth:mfa.settings.on' : 'auth:mfa.settings.off')}</Badge>}
      >
        <div className="space-y-4">
          {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
          {body}
        </div>
      </Card>
    </div>
  );
}

/** A refusal that means the screen's idea of the state is out of date: read /me again and start over, saying why. */
function isStale(error: unknown): boolean {
  return error instanceof ApiError
    && (error.code === ERROR_CODES.MFA_ALREADY_ENROLLED || error.code === ERROR_CODES.MFA_NOT_ENROLLED);
}

function StartSetup({ onStarted }: { onStarted: (start: MfaEnrollStartResult) => void }) {
  const { t } = useTranslation('auth');
  const api = useApi();
  const { forError } = useErrorText();
  const { refetch } = useSubscription();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      onStarted(await api.mfaEnrollStart());
    } catch (e) {
      setError(forError(e));
      if (isStale(e)) void refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="text-sm text-ink-muted">{t('mfa.settings.intro')}</p>
      {error && <Alert>{error}</Alert>}
      <Button onClick={() => void start()} loading={busy} className="min-h-11">{t('mfa.settings.start')}</Button>
    </>
  );
}

function EnrolledActions({ onRegenerate, onDisable }: { onRegenerate: () => void; onDisable: () => void }) {
  const { t } = useTranslation('auth');
  return (
    <>
      <p className="text-sm text-ink-muted">{t('mfa.settings.onBody')}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" className="min-h-11" onClick={onRegenerate}>{t('mfa.settings.regenerate')}</Button>
        <Button variant="secondary" className="min-h-11" onClick={onDisable}>{t('mfa.settings.disable')}</Button>
      </div>
    </>
  );
}

/**
 * One of the three code forms' submit, with the password when the form has one: a wrong password is the password
 * field's error; a wrong code clears the code (useCodeForm); a stale state goes back with the server's message.
 */
function usePasswordAndCode(onStale: (message: string) => void) {
  const form = useCodeForm();
  const { forError, forIssues } = useErrorText();
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | undefined>();

  function run<T>(
    parsed: { success: true; data: T } | { success: false; error: { issues: Parameters<typeof forIssues>[0] } },
    send: (data: T) => Promise<void>,
  ) {
    setPasswordError(undefined);
    if (!parsed.success) {
      const issues = forIssues(parsed.error.issues);
      setPasswordError(issues['currentPassword']);
      form.setFieldError(issues['code']);
      return;
    }
    void form.submit(async () => {
      try {
        await send(parsed.data);
      } catch (error) {
        if (error instanceof ApiError && error.code === ERROR_CODES.WRONG_CURRENT_PASSWORD) {
          setPasswordError(forError(error));
          return;
        }
        if (isStale(error)) {
          onStale(forError(error));
          return;
        }
        throw error;
      }
    });
  }

  // A message goes as soon as its field is edited; the code and the password are only judged by the server.
  const editPassword = (value: string) => { setPassword(value); setPasswordError(undefined); };
  return { form, password, setPassword: editPassword, passwordError, run };
}

function PasswordField({ value, onChange, error, id }: { value: string; onChange: (v: string) => void; error?: string; id: string }) {
  const { t } = useTranslation('auth');
  return (
    <Field id={id} label={t('mfa.settings.currentPassword')} error={error} required>
      <PasswordInput name="currentPassword" autoComplete="current-password" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

function FormButtons({ submit, busy, onCancel }: { submit: string; busy: boolean; onCancel: () => void }) {
  const { t } = useTranslation('auth');
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" loading={busy} className="min-h-11">{submit}</Button>
      <Button variant="ghost" className="min-h-11" onClick={onCancel}>{t('mfa.settings.cancel')}</Button>
    </div>
  );
}

function SetupForm({ start, onCancel, onEnrolled, onStale }: {
  start: MfaEnrollStartResult; onCancel: () => void; onEnrolled: (codes: string[]) => void; onStale: (message: string) => void;
}) {
  const { t } = useTranslation('auth');
  const api = useApi();
  const { form, password, setPassword, passwordError, run } = usePasswordAndCode(onStale);
  const qr = useQrDataUrl(start.otpauthUri);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(mfaEnrollConfirmSchema.safeParse({ currentPassword: password, code: form.value }), async (input) => {
      const { recoveryCodes } = await api.mfaEnrollConfirm(input);
      onEnrolled(recoveryCodes);
    });
  }

  return (
    <>
      <div className="space-y-1">
        <h3 className="font-semibold text-ink">{t('mfa.settings.setupTitle')}</h3>
        <p className="text-sm text-ink-muted">{t('mfa.settings.setupBody')}</p>
      </div>
      <div className="flex flex-col items-center gap-3 rounded-card border border-slate-200 bg-card p-4">
        <QrImage src={qr} alt={t('mfa.settings.qrAlt')} />
        <SetupKey secret={start.secret} label={t('mfa.settings.secret')} />
        <dl className="w-full space-y-1">
          <dt className="text-sm font-semibold text-ink-muted">{t('mfa.settings.uri')}</dt>
          <dd>
            <code
              dir="ltr" // logical-css-ignore: an otpauth URI is direction-fixed content
              data-testid="mfa-otpauth-uri"
              className="block select-all break-all font-mono text-xs text-ink">{start.otpauthUri}</code>
          </dd>
        </dl>
        <a href={start.otpauthUri} className="inline-flex min-h-11 items-center font-semibold text-brand-700 underline">
          {t('mfa.settings.openLink')}
        </a>
      </div>
      {form.formError && <Alert>{form.formError}</Alert>}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <PasswordField id="mfa-setup-password" value={password} onChange={setPassword} error={passwordError} />
        <Field id="mfa-setup-code" label={t('mfa.settings.code')} hint={t('mfa.settings.codeHint')} error={form.fieldError} required>
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- turns CodeInput's autofocus OFF: the password comes first here */}
          <CodeInput value={form.value} onChange={form.setValue} autoFocus={false} />
        </Field>
        <FormButtons submit={t('mfa.settings.confirm')} busy={form.busy} onCancel={onCancel} />
      </form>
    </>
  );
}

function RegenerateForm({ onCancel, onCodes, onStale }: { onCancel: () => void; onCodes: (codes: string[]) => void; onStale: (message: string) => void }) {
  const { t } = useTranslation('auth');
  const api = useApi();
  const { form, run } = usePasswordAndCode(onStale);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(mfaRecoveryCodesSchema.safeParse({ code: form.value }), async (input) => {
      const { recoveryCodes } = await api.mfaRecoveryCodes(input);
      onCodes(recoveryCodes);
    });
  }

  return (
    <>
      <div className="space-y-1">
        <h3 className="font-semibold text-ink">{t('mfa.settings.regenerate')}</h3>
        <p className="text-sm text-ink-muted">{t('mfa.settings.regenerateBody')}</p>
      </div>
      {form.formError && <Alert>{form.formError}</Alert>}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Field id="mfa-regenerate-code" label={t('mfa.settings.code')} hint={t('mfa.settings.nextCode')} error={form.fieldError} required>
          <CodeInput value={form.value} onChange={form.setValue} />
        </Field>
        <FormButtons submit={t('mfa.settings.regenerateSubmit')} busy={form.busy} onCancel={onCancel} />
      </form>
    </>
  );
}

function DisableForm({ onCancel, onDisabled, onStale }: { onCancel: () => void; onDisabled: () => void; onStale: (message: string) => void }) {
  const { t } = useTranslation('auth');
  const api = useApi();
  const { form, password, setPassword, passwordError, run } = usePasswordAndCode(onStale);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(mfaDisableSchema.safeParse({ currentPassword: password, code: form.value }), async (input) => {
      await api.mfaDisable(input);
      onDisabled();
    });
  }

  return (
    <>
      <div className="space-y-1">
        <h3 className="font-semibold text-ink">{t('mfa.settings.disable')}</h3>
        <p className="text-sm text-ink-muted">{t('mfa.settings.disableBody')}</p>
      </div>
      {form.formError && <Alert>{form.formError}</Alert>}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <PasswordField id="mfa-disable-password" value={password} onChange={setPassword} error={passwordError} />
        <Field id="mfa-disable-code" label={t('mfa.settings.code')} hint={t('mfa.settings.nextCode')} error={form.fieldError} required>
          {/* eslint-disable-next-line jsx-a11y/no-autofocus -- turns CodeInput's autofocus OFF: the password comes first here */}
          <CodeInput value={form.value} onChange={form.setValue} autoFocus={false} />
        </Field>
        <FormButtons submit={t('mfa.settings.disableSubmit')} busy={form.busy} onCancel={onCancel} />
      </form>
    </>
  );
}
