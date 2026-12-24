import { useEffect, useId, useState, type ComponentProps, type ReactNode } from 'react';
import { ERROR_CODES } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useErrorText } from '../auth/formErrors';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Input } from './ui/Input';

/**
 * The pieces of a two-step (TOTP) screen shared by the platform console (M10 gap 7) and the tenant app (M14, O1,
 * D-110): the code form's submit, the code and recovery-code fields, the setup key, the recovery codes shown once,
 * and the "a recovery code was spent" notice. They carry no text of their own: each realm passes its own (the
 * platform's lives in `platform.json`, the tenant's in `auth.json`), so neither depends on the other's namespace.
 */

/**
 * A code form's submit: an expired step token (`MFA_TOKEN_INVALID`) sends the user back to the password, when the
 * form has a password step to go back to; a wrong code is shown and the field is cleared for the next one; anything
 * else (RATE_LIMITED among them) is shown and the step stays.
 */
export function useCodeForm(onRestart?: (message: string | null) => void) {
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
      if (onRestart && error instanceof ApiError && error.code === ERROR_CODES.MFA_TOKEN_INVALID) {
        onRestart(forError(error));
        return;
      }
      if (error instanceof ApiError && error.code === ERROR_CODES.MFA_INVALID_CODE) setValue('');
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  /** Typing takes the message away: it was about the code just replaced. */
  const edit = (next: string) => { setValue(next); setFieldError(undefined); };
  return { value, setValue: edit, fieldError, setFieldError, formError, setFormError, busy, submit };
}

type WiredInput = { value: string; onChange: (v: string) => void } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>;

/** The six-digit field. `one-time-code` lets a phone offer the code from the authenticator. Field wires the rest. */
export function CodeInput({ value, onChange, ...wired }: WiredInput) {
  return (
    <Input
      // eslint-disable-next-line jsx-a11y/no-autofocus -- the code is the one input its step exists for; a caller passes autoFocus={false} where it is not
      autoFocus
      {...wired}
      name={wired.name ?? 'code'}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={16}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      ltr
    />
  );
}

/** A recovery code as printed (`xxxxx-xxxxx`): Latin, so it reads left to right in Arabic too. */
export function RecoveryCodeInput({ value, onChange, ...wired }: WiredInput) {
  return (
    <Input
      // eslint-disable-next-line jsx-a11y/no-autofocus -- the recovery code is the one input its step exists for
      autoFocus
      {...wired}
      name="recoveryCode"
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      maxLength={32}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      ltr
    />
  );
}

/**
 * The QR as a PNG data URL (the CSP allows `img-src data:`). qrcode is loaded with import(), so it is its own chunk,
 * out of the main bundle (the service worker still precaches it). It is CommonJS: its API is the default export.
 */
async function qrDataUrl(text: string): Promise<string> {
  const { default: qrcode } = await import('qrcode');
  return qrcode.toDataURL(text, { errorCorrectionLevel: 'M', margin: 1, width: 192 });
}

/** The otpauth URI as a QR image, null until encoded. A failed encoder stays null: the setup key works on its own. */
export function useQrDataUrl(text: string): string | null {
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setQr(null);
    qrDataUrl(text).then((src) => { if (live) setQr(src); }, () => undefined);
    return () => { live = false; };
  }, [text]);
  return qr;
}

/** The QR in a fixed 192 px box, so the layout does not jump when it arrives. */
export function QrImage({ src, alt }: { src: string | null; alt: string }) {
  return (
    <div className="flex size-48 items-center justify-center">
      {src && <img src={src} alt={alt} width={192} height={192} />}
    </div>
  );
}

/** "ABCDEFGH…" as "ABCD EFGH …", for typing into an authenticator by hand. */
export const groupsOfFour = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret;

/** The base32 setup key, grouped, isolated left to right inside an Arabic page. */
export function SetupKey({ secret, label }: { secret: string; label: string }) {
  return (
    <dl className="space-y-1 text-center">
      <dt className="text-sm font-semibold text-ink-muted">{label}</dt>
      <dd>
        <code
          dir="ltr" // logical-css-ignore: a base32 key is direction-fixed content
          data-testid="mfa-setup-key"
          className="select-all break-all font-mono text-base text-ink">{groupsOfFour(secret)}</code>
      </dd>
    </dl>
  );
}

export interface RecoveryCodesText {
  title: string;
  subtitle: string;
  copy: string;
  copied: string;
  saved: string;
}

/**
 * Ruling M10-c (and O1 for the tenant): the 10 single-use recovery codes, shown this once. The caller moves on only
 * after "I have saved them". `heading` is h1 where the codes are the whole screen, lower inside a page.
 */
export function RecoveryCodes({ codes, onSaved, text, heading: Heading = 'h1' }: {
  codes: string[];
  onSaved: () => void;
  text: RecoveryCodesText;
  heading?: 'h1' | 'h2' | 'h3';
}) {
  const headingId = useId();
  const [copied, setCopied] = useState(false);

  function copy() {
    // A browser that refuses the clipboard leaves the codes on screen to copy by hand.
    navigator.clipboard?.writeText(codes.join('\n')).then(() => setCopied(true), () => undefined);
  }

  return (
    <>
      <div className="space-y-1">
        <Heading id={headingId} className={Heading === 'h1' ? 'text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink' : 'text-lg font-semibold text-ink'}>
          {text.title}
        </Heading>
        <p className="text-sm text-ink-muted">{text.subtitle}</p>
      </div>
      <ol
        aria-labelledby={headingId}
        dir="ltr" // logical-css-ignore: recovery codes are direction-fixed content
        data-testid="mfa-recovery-codes"
        className="grid grid-cols-2 gap-2 rounded-card border border-slate-200 bg-white p-4 font-mono text-base text-ink">
        {codes.map((code) => <li key={code}>{code}</li>)}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={copy}>{copied ? text.copied : text.copy}</Button>
        <Button onClick={onSaved} className="flex-1">{text.saved}</Button>
      </div>
    </>
  );
}

/** At or below this many codes left, the notice advises getting new ones. */
export const FEW_RECOVERY_CODES = 3;

export interface RecoveryCodeSpentText {
  title: string;
  /** Already counted ("2 recovery codes are left"): plural forms are the caller's i18n call. */
  remaining: string;
  low: ReactNode;
  continue: string;
}

/** After a recovery-code sign-in (M10 final review I3): how many codes are left, then the app. */
export function RecoveryCodeSpent({ remaining, onContinue, text }: { remaining: number; onContinue: () => void; text: RecoveryCodeSpentText }) {
  return (
    <>
      <div className="space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink">{text.title}</h1>
        <p className="text-sm text-ink-muted">{text.remaining}</p>
      </div>
      {remaining <= FEW_RECOVERY_CODES && <Alert tone="warning">{text.low}</Alert>}
      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- the screen's only action, shown in place of the sign-in form */}
      <Button onClick={onContinue} className="w-full" autoFocus>{text.continue}</Button>
    </>
  );
}
