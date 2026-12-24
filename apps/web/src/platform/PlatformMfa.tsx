import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  platformMfaEnrollConfirmSchema,
  platformMfaVerifySchema,
  type PlatformMfaEnrollConfirmResult,
  type PlatformMfaVerifyResult,
} from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import {
  CodeInput, QrImage, RecoveryCodeInput, RecoveryCodeSpent, RecoveryCodes, SetupKey, useCodeForm, useQrDataUrl,
} from '../components/MfaParts';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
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

function VerifyStep({ mfaToken, onRestart }: { mfaToken: string; onRestart: PlatformMfaProps['onRestart'] }) {
  const { t } = useTranslation('platform');
  const { forIssues } = useErrorText();
  const form = useCodeForm(onRestart);
  const [useRecovery, setUseRecovery] = useState(false);
  const [spent, setSpent] = useState<PlatformMfaVerifyResult | null>(null);

  if (spent?.recoveryCodesRemaining !== undefined) {
    const remaining = spent.recoveryCodesRemaining;
    return (
      <RecoveryCodeSpent
        remaining={remaining}
        onContinue={() => setPlatformSession(spent.accessToken, spent.admin)}
        text={{
          title: t('mfa.recoveryUsed.title'),
          remaining: t('mfa.recoveryUsed.remaining', { count: remaining }),
          low: t('mfa.recoveryUsed.low'),
          continue: t('mfa.recoveryUsed.continue'),
        }}
      />
    );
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
        <h1 className="text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('mfa.verify.title')}</h1>
        <p className="text-sm text-ink-muted">{t(useRecovery ? 'mfa.verify.recoverySubtitle' : 'mfa.verify.subtitle')}</p>
      </div>
      {form.formError && <Alert>{form.formError}</Alert>}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {useRecovery ? (
          <Field key="recovery" id="recoveryCode" label={t('mfa.verify.recoveryCode')} error={form.fieldError} required>
            <RecoveryCodeInput value={form.value} onChange={form.setValue} />
          </Field>
        ) : (
          <Field key="code" id="code" label={t('mfa.verify.code')} error={form.fieldError} required>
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
  const qr = useQrDataUrl(otpauthUri);
  const [enrolled, setEnrolled] = useState<PlatformMfaEnrollConfirmResult | null>(null);

  if (enrolled) {
    return (
      <RecoveryCodes
        codes={enrolled.recoveryCodes}
        onSaved={() => setPlatformSession(enrolled.accessToken, enrolled.admin)}
        text={{
          title: t('mfa.recovery.title'),
          subtitle: t('mfa.recovery.subtitle'),
          copy: t('mfa.recovery.copy'),
          copied: t('mfa.recovery.copied'),
          saved: t('mfa.recovery.saved'),
        }}
      />
    );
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
        <h1 className="text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('mfa.enroll.title')}</h1>
        <p className="text-sm text-ink-muted">{t('mfa.enroll.subtitle')}</p>
      </div>
      <div className="flex flex-col items-center gap-3 rounded-card border border-slate-200 bg-white p-4">
        <QrImage src={qr} alt={t('mfa.enroll.qrAlt')} />
        <SetupKey secret={secret} label={t('mfa.enroll.secret')} />
      </div>
      {form.formError && <Alert>{form.formError}</Alert>}
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Field id="code" label={t('mfa.enroll.code')} hint={t('mfa.enroll.codeHint')} error={form.fieldError} required>
          <CodeInput value={form.value} onChange={form.setValue} />
        </Field>
        <Button type="submit" loading={form.busy} className="w-full">{t('mfa.enroll.submit')}</Button>
      </form>
      <Button variant="ghost" onClick={() => onRestart(null)}>{t('mfa.back')}</Button>
    </>
  );
}
