import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES, InvoiceStatus, type Invoice, type PayMethod } from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/queries';
import { useErrorText } from '../../auth/formErrors';
import { isolateValues } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Field } from '../../components/ui/Field';
import { Input } from '../../components/ui/Input';
import { westernDigits } from '../../components/westernDigits';
import { POLL_INTERVAL_MS, POLL_MAX_TICKS } from './polling';

/** M15 (C21, D-123): every this many ticks (15 s) the poll also asks how the attempt stands, to stop early on a failure. */
export const ATTEMPT_CHECK_EVERY_TICKS = 5;

type Phase = 'form' | 'waiting' | 'paid' | 'timeout' | 'failed';

/**
 * Pays one OPEN invoice: M-Pesa (phone, then waits and polls) or card (redirects). Open to a read-only company (D-049).
 * M15 (C18, C21, D-123): the methods come from the summary (M-Pesa is absent for a company outside Kenya); while
 * waiting, every 5th tick also asks the attempt route, and a FAILED answer stops the wait with the provider's reason.
 */
export function PayPanel({ invoice, kes, methods, returning = false, onClose, onPaid }: {
  invoice: Invoice;
  kes: (n: number) => string;
  methods: readonly PayMethod[];
  /** I1: back from the provider's page; the payment is already in flight, so the panel only confirms it. */
  returning?: boolean;
  onClose: () => void;
  onPaid: () => Promise<void>;
}) {
  const { t } = useTranslation(['billing', 'common']);
  const api = useApi();
  const { forError } = useErrorText();
  const [method, setMethod] = useState<PayMethod>(methods.includes('MPESA') ? 'MPESA' : 'CARD');
  const [failure, setFailure] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [needEmail, setNeedEmail] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<Phase>(returning ? 'waiting' : 'form');
  const paidRef = useRef(onPaid);
  paidRef.current = onPaid;

  useEffect(() => {
    if (phase !== 'waiting') return undefined;
    let ticks = 0;
    let done = false;
    let inFlight = false;
    const timer = setInterval(() => {
      ticks += 1;
      if (inFlight) return;
      inFlight = true;
      void (async () => {
        try {
          const latest = await api.billingInvoice(invoice.id);
          if (done) return;
          if (latest.status === InvoiceStatus.PAID) {
            done = true;
            clearInterval(timer);
            setPhase('paid');
            await paidRef.current();
            return;
          }
          if (ticks % ATTEMPT_CHECK_EVERY_TICKS === 0) {
            const attempt = await api.billingAttempt(invoice.id);
            if (done) return;
            if (attempt.status === 'FAILED') {
              done = true;
              clearInterval(timer);
              setFailure(attempt.reason);
              setPhase('failed');
              return;
            }
          }
        } catch {
          // A failed poll is retried on the next tick until the time is up.
        } finally {
          inFlight = false;
        }
        if (!done && ticks >= POLL_MAX_TICKS) {
          done = true;
          clearInterval(timer);
          setPhase('timeout');
        }
      })();
    }, POLL_INTERVAL_MS);
    return () => { done = true; clearInterval(timer); };
  }, [phase, api, invoice.id]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPhoneError(null);
    const body: { method: PayMethod; phone?: string; email?: string } = { method };
    if (method === 'MPESA') {
      const digits = westernDigits(phone).trim();
      if (!/^\+?[0-9 ]{9,20}$/.test(digits)) {
        setPhoneError(t('billing:pay.phoneInvalid'));
        return;
      }
      body.phone = digits;
    }
    if (email.trim()) body.email = email.trim();
    setBusy(true);
    try {
      const result = await api.billingPayInvoice(invoice.id, body);
      if (result.kind === 'REDIRECT') window.location.assign(result.url);
      else setPhase('waiting');
    } catch (e) {
      if (e instanceof ApiError && e.code === ERROR_CODES.BILLING_EMAIL_REQUIRED) setNeedEmail(true);
      setError(forError(e));
    } finally {
      setBusy(false);
    }
  }

  const label = t('billing:pay.region', { number: invoice.displayNumber });
  return (
    <Card title={label} className="space-y-3 !border-brand-300">
      <p className="text-ink">{t('billing:pay.amount', { amount: kes(invoice.amountKes) })}</p>
      {phase === 'form' && (
        <form onSubmit={(e) => void submit(e)} className="space-y-3" noValidate>
          <p className="text-sm text-ink-muted">{t('billing:refundRule')}</p>
          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 text-sm font-semibold text-ink">{t('billing:pay.method')}</legend>
            {methods.map((m) => (
              <label key={m} className="flex min-h-11 items-center gap-2">
                <input type="radio" name={`method-${invoice.id}`} checked={method === m} onChange={() => setMethod(m)} />
                {t(m === 'MPESA' ? 'billing:pay.mpesa' : 'billing:pay.card')}
              </label>
            ))}
          </fieldset>
          {method === 'MPESA' && (
            <Field id="pay-phone" label={t('billing:pay.phone')} hint={t('billing:pay.phoneHint')} error={phoneError ?? undefined}>
              <Input ltr inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
          )}
          {needEmail && (
            <Field id="pay-email" label={t('billing:pay.email')}>
              <Input ltr type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
          )}
          {error && <Alert>{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy}>{t(method === 'MPESA' ? 'billing:pay.sendMpesa' : 'billing:pay.continueCard')}</Button>
            <Button variant="ghost" onClick={onClose}>{t('billing:pay.close')}</Button>
          </div>
        </form>
      )}
      {phase === 'waiting' && <p role="status" className="text-ink">{t(returning ? 'billing:pay.confirming' : 'billing:pay.waiting')}</p>}
      {phase === 'paid' && (
        <>
          <p role="status" className="font-semibold text-success-700">{t('billing:pay.paid')}</p>
          <Button variant="ghost" onClick={onClose}>{t('billing:pay.close')}</Button>
        </>
      )}
      {phase === 'failed' && (
        <>
          <Alert>{failure ? isolateValues(t, 'billing:pay.failedReason', { reason: <bdi>{failure}</bdi> }) : t('billing:pay.failed')}</Alert>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => { setFailure(null); setPhase('form'); }}>{t('billing:pay.tryAgain')}</Button>
            <Button variant="ghost" onClick={onClose}>{t('billing:pay.close')}</Button>
          </div>
        </>
      )}
      {phase === 'timeout' && (
        <>
          <Alert tone="warning">{t('billing:pay.timeout')}</Alert>
          <Button variant="ghost" onClick={onClose}>{t('billing:pay.close')}</Button>
        </>
      )}
    </Card>
  );
}
