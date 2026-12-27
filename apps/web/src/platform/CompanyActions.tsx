import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  InvoiceStatus,
  SETUP_FEE_SUGGESTIONS_KES,
  formatInt,
  platformCompanyCountrySchema,
  platformManualPaymentSchema,
  platformSetupFeeSchema,
  type Invoice,
  type LocaleValue,
  type PlatformCompanyRow,
  type PlatformPaymentResult,
} from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { SelectField } from '../components/ui/SelectField';
import { useFormErrors } from '../components/ui/formValidation';
import { platformPost, platformPut } from './platformClient';

/**
 * M36: what an operator does to a company, each in a dialog opened from its page. All three used to stand open on every
 * company's page, two long forms and a third, before anything about the company's own money.
 */
interface ActionProps {
  companyId: string;
  onClose: () => void;
  /** It went through: the page says so and reads the company again. */
  onDone: (message: string, tone: 'success' | 'warning') => void;
}

const MANUAL_METHODS = ['BANK_TRANSFER', 'OTHER'] as const;

/** `yyyy-mm-ddThh:mm` in the browser's zone, the value a datetime-local input holds. */
function localNow(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** The datetime-local value as an instant the API accepts, or the raw text (which the schema then refuses). */
function toInstant(local: string): string {
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? local : date.toISOString();
}

function DialogActions({ busy, submit, onClose }: { busy: boolean; submit: string; onClose: () => void }) {
  const { t } = useTranslation('common');
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="ghost" disabled={busy} onClick={onClose}>{t('actions.cancel')}</Button>
      <Button type="submit" loading={busy}>{submit}</Button>
    </div>
  );
}

/** Reference, method and paid-at: the fields the payment and setup-fee forms share. */
function ManualPaymentFields({ errors, prefix }: { errors: Record<string, string>; prefix: string }) {
  const { t } = useTranslation('platform');
  return (
    <>
      <Field id={`${prefix}-reference`} label={t('detail.record.reference')} error={errors['reference']} required>
        <Input name="reference" autoComplete="off" ltr />
      </Field>
      <SelectField id={`${prefix}-method`} name="method" label={t('detail.record.method')} defaultValue="BANK_TRANSFER">
        {MANUAL_METHODS.map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}
      </SelectField>
      <Field id={`${prefix}-paidAt`} label={t('detail.record.paidAt')} error={errors['paidAt']} required>
        <Input name="paidAt" type="datetime-local" defaultValue={localNow()} ltr />
      </Field>
    </>
  );
}

/** A transfer or other payment made outside the card, against one open invoice. The caller offers it only when there is one. */
export function RecordPaymentDialog({ companyId, invoices, onClose, onDone }: ActionProps & { invoices: Invoice[] }) {
  const { t, i18n } = useTranslation(['platform', 'common']);
  const locale = i18n.language as LocaleValue;
  const { forError, forIssues } = useErrorText();
  const open = invoices.filter((i) => i.status === InvoiceStatus.OPEN);
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = open.find((i) => i.id === invoiceId) ?? open[0];
  // Until the operator types, the amount is the selected invoice's.
  const amountText = amount === '' && selected ? String(selected.amountKes) : amount;

  const parseForm = (element: HTMLFormElement) => {
    const form = new FormData(element);
    const note = String(form.get('note') ?? '').trim();
    return platformManualPaymentSchema.safeParse({
      invoiceId: selected?.id,
      amountKes: Number(westernDigits(amountText.trim()) || Number.NaN),
      method: form.get('method'),
      reference: form.get('reference'),
      paidAt: toInstant(String(form.get('paidAt') ?? '')),
      ...(note ? { note } : {}),
    });
  };
  const { errors, refuse, clear, formProps } = useFormErrors((element) => {
    const parsed = parseForm(element);
    return parsed.success ? {} : forIssues(parsed.error.issues);
  });

  function pick(id: string) {
    setInvoiceId(id);
    const next = open.find((i) => i.id === id);
    if (next) setAmount(String(next.amountKes));
  }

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
      const result = await platformPost<PlatformPaymentResult>(`/platform/companies/${companyId}/payments`, parsed.data);
      const applied = result.outcome === 'APPLIED';
      onDone(t(applied ? 'platform:detail.record.done' : 'platform:detail.record.unapplied'), applied ? 'success' : 'warning');
    } catch (error) {
      setFormError(forError(error));
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? () => {} : onClose} title={t('platform:detail.record.title')}>
      <form onSubmit={(e) => void onSubmit(e)} {...formProps} noValidate className="space-y-4">
        <p className="text-sm text-ink-muted">{t('platform:detail.record.hint')}</p>
        <SelectField id="pay-invoice" label={t('platform:detail.record.invoice')} value={selected?.id ?? ''} onChange={(e) => pick(e.target.value)}>
          {open.map((i) => (
            <option key={i.id} value={i.id}>{i.displayNumber} · {t('platform:kes', { amount: formatInt(i.amountKes, locale) })}</option>
          ))}
        </SelectField>
        <Field id="pay-amount" label={t('platform:detail.record.amount')} error={errors['amountKes']} required>
          <Input
            name="amountKes"
            inputMode="numeric"
            ltr
            value={amountText}
            onChange={(e) => setAmount(westernDigits(e.target.value))}
          />
        </Field>
        <ManualPaymentFields errors={errors} prefix="pay" />
        <Field id="pay-note" label={t('platform:detail.record.note')} error={errors['note']}>
          <Input name="note" autoComplete="off" />
        </Field>
        {formError && <Alert>{formError}</Alert>}
        <DialogActions busy={busy} submit={t('platform:detail.record.submit')} onClose={onClose} />
      </form>
    </Dialog>
  );
}

export function SetupFeeDialog({ companyId, onClose, onDone }: ActionProps) {
  const { t, i18n } = useTranslation(['platform', 'common']);
  const locale = i18n.language as LocaleValue;
  const { forError, forIssues } = useErrorText();
  const [withMigration, setWithMigration] = useState(false);
  const [amount, setAmount] = useState('');
  const parseForm = (element: HTMLFormElement) => {
    const form = new FormData(element);
    return platformSetupFeeSchema.safeParse({
      withMigration,
      amountKes: Number(westernDigits(amount.trim()) || Number.NaN),
      reference: form.get('reference'),
      paidAt: toInstant(String(form.get('paidAt') ?? '')),
      method: form.get('method'),
    });
  };
  const { errors, refuse, clear, formProps } = useFormErrors((element) => {
    const parsed = parseForm(element);
    return parsed.success ? {} : forIssues(parsed.error.issues);
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function suggest(migration: boolean) {
    setWithMigration(migration);
    setAmount(String(migration ? SETUP_FEE_SUGGESTIONS_KES.withMigration : SETUP_FEE_SUGGESTIONS_KES.withoutMigration));
  }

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
      await platformPost(`/platform/companies/${companyId}/setup-fee`, parsed.data);
      onDone(t('platform:detail.setupFee.done'), 'success');
    } catch (error) {
      setFormError(forError(error));
      setBusy(false);
    }
  }

  const money = (n: number) => formatInt(n, locale);
  return (
    <Dialog open onClose={busy ? () => {} : onClose} title={t('platform:detail.setupFee.title')}>
      <form onSubmit={(e) => void onSubmit(e)} {...formProps} noValidate className="space-y-4">
        <p className="text-sm text-ink-muted">{t('platform:detail.setupFee.hint')}</p>
        <div className="grid gap-2">
          <Button variant="secondary" size="sm" onClick={() => suggest(false)}>
            {t('platform:detail.setupFee.suggestWithout', { amount: money(SETUP_FEE_SUGGESTIONS_KES.withoutMigration) })}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => suggest(true)}>
            {t('platform:detail.setupFee.suggestWith', { amount: money(SETUP_FEE_SUGGESTIONS_KES.withMigration) })}
          </Button>
        </div>
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
          <input type="checkbox" className="h-5 w-5" checked={withMigration} onChange={(e) => setWithMigration(e.target.checked)} />
          {t('platform:detail.setupFee.withMigration')}
        </label>
        <Field id="fee-amount" label={t('platform:detail.setupFee.amount')} error={errors['amountKes']} required>
          <Input name="amountKes" inputMode="numeric" ltr value={amount} onChange={(e) => setAmount(westernDigits(e.target.value))} />
        </Field>
        <ManualPaymentFields errors={errors} prefix="fee" />
        {formError && <Alert>{formError}</Alert>}
        <DialogActions busy={busy} submit={t('platform:detail.setupFee.submit')} onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** M15 (C18, D-123): the company's country, which decides whether its pay form offers M-Pesa. */
export function CountryDialog({ company, onClose, onDone }: { company: PlatformCompanyRow } & Omit<ActionProps, 'companyId'>) {
  const { t } = useTranslation('platform');
  const { forError, forIssues } = useErrorText();
  const [value, setValue] = useState(company.country ?? '');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(country: string | null) {
    setFormError(null);
    const parsed = platformCompanyCountrySchema.safeParse({ country });
    if (!parsed.success) {
      setFieldError(forIssues(parsed.error.issues)['country']);
      return;
    }
    setFieldError(undefined);
    setBusy(true);
    try {
      await platformPut<PlatformCompanyRow>(`/platform/companies/${company.id}/country`, parsed.data);
      onDone(t('detail.country.saved'), 'success');
    } catch (error) {
      setFormError(forError(error));
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={busy ? () => {} : onClose} title={t('detail.country.title')}>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void save(westernDigits(value).trim()); }}>
        <p className="text-sm text-ink-muted">{t('detail.country.hint')}</p>
        <Field id="company-country" label={t('detail.country.label')} error={fieldError} required>
          <Input name="country" autoComplete="off" maxLength={2} ltr value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        {company.country && (
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void save(null)}>{t('detail.country.clear')}</Button>
        )}
        {formError && <Alert>{formError}</Alert>}
        <DialogActions busy={busy} submit={t('detail.country.save')} onClose={onClose} />
      </form>
    </Dialog>
  );
}
