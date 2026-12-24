import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  DEFAULT_TIMEZONE,
  InvoiceStatus,
  SETUP_FEE_SUGGESTIONS_KES,
  dayInZone,
  exportAllowed,
  formatInt,
  platformCompanyCountrySchema,
  platformManualPaymentSchema,
  platformResolvePaymentSchema,
  platformSetupFeeSchema,
  type Invoice,
  type LocaleValue,
  type PlatformCompanyDetail,
  type PlatformCompanyRow,
  type PlatformPayment,
  type PlatformPaymentResult,
} from '@raseed/shared';
import type { DownloadedFile } from '../api/client';
import { useErrorText } from '../auth/formErrors';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { saveFile } from '../components/useDownload';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { SelectField } from '../components/ui/SelectField';
import { TableWrap } from '../components/ui/TableWrap';
import { PaddleSection } from './PaddleSection';
import { platformPost, platformPut } from './platformClient';
import { usePlatformLoad } from './usePlatformLoad';
import { useFormErrors } from '../components/ui/formValidation';

const box = 'space-y-3 rounded-card border border-slate-200 bg-white p-4';
const th = 'p-2 text-start font-semibold text-ink-muted';
const td = 'p-2 align-top';
/** Money aligns to the end, header and cell, so the column's figures line up in both directions. */
const thMoney = 'p-2 text-end font-semibold text-ink-muted';
const tdMoney = `${td} text-end tabular-nums`;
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

function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className={box}>
      <h2 id={id} className="text-xl font-semibold tracking-tight rtl:tracking-normal text-ink">{title}</h2>
      {hint && <p className="text-sm text-ink-muted">{hint}</p>}
      {children}
    </section>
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

function RecordPayment({ companyId, invoices, onDone }: { companyId: string; invoices: Invoice[]; onDone: () => void }) {
  const { t, i18n } = useTranslation(['platform', 'common']);
  const locale = i18n.language as LocaleValue;
  const { forError, forIssues } = useErrorText();
  const open = invoices.filter((i) => i.status === InvoiceStatus.OPEN);
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);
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
    setDone(null);
    const parsed = parseForm(event.currentTarget);
    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), event.currentTarget);
      return;
    }
    clear();
    setBusy(true);
    try {
      const result = await platformPost<PlatformPaymentResult>(`/platform/companies/${companyId}/payments`, parsed.data);
      setDone(result.outcome === 'APPLIED' ? t('platform:detail.record.done') : t('platform:detail.record.unapplied'));
      setAmount('');
      setFormKey((n) => n + 1);
      onDone();
    } catch (error) {
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id="record-title" title={t('platform:detail.record.title')} hint={t('platform:detail.record.hint')}>
      {open.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('platform:detail.record.noOpen')}</p>
      ) : (
        <form key={formKey} onSubmit={(e) => void onSubmit(e)} {...formProps} noValidate className="space-y-3">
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
          <Button type="submit" loading={busy}>{t('platform:detail.record.submit')}</Button>
        </form>
      )}
      {done && <p role="status" className="text-sm font-medium text-success-700">{done}</p>}
    </Section>
  );
}

function SetupFee({ companyId, onDone }: { companyId: string; onDone: () => void }) {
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
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);

  function suggest(migration: boolean) {
    setWithMigration(migration);
    setAmount(String(migration ? SETUP_FEE_SUGGESTIONS_KES.withMigration : SETUP_FEE_SUGGESTIONS_KES.withoutMigration));
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setDone(false);
    const parsed = parseForm(event.currentTarget);
    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), event.currentTarget);
      return;
    }
    clear();
    setBusy(true);
    try {
      await platformPost(`/platform/companies/${companyId}/setup-fee`, parsed.data);
      setDone(true);
      setAmount('');
      setWithMigration(false);
      setFormKey((n) => n + 1);
      onDone();
    } catch (error) {
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  const money = (n: number) => formatInt(n, locale);
  return (
    <Section id="setup-title" title={t('platform:detail.setupFee.title')} hint={t('platform:detail.setupFee.hint')}>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" className="border border-brand-700" onClick={() => suggest(false)}>
          {t('platform:detail.setupFee.suggestWithout', { amount: money(SETUP_FEE_SUGGESTIONS_KES.withoutMigration) })}
        </Button>
        <Button variant="ghost" className="border border-brand-700" onClick={() => suggest(true)}>
          {t('platform:detail.setupFee.suggestWith', { amount: money(SETUP_FEE_SUGGESTIONS_KES.withMigration) })}
        </Button>
      </div>
      <form key={formKey} onSubmit={(e) => void onSubmit(e)} {...formProps} noValidate className="space-y-3">
        <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" checked={withMigration} onChange={(e) => setWithMigration(e.target.checked)} />
          {t('platform:detail.setupFee.withMigration')}
        </label>
        <Field id="fee-amount" label={t('platform:detail.setupFee.amount')} error={errors['amountKes']} required>
          <Input name="amountKes" inputMode="numeric" ltr value={amount} onChange={(e) => setAmount(westernDigits(e.target.value))} />
        </Field>
        <ManualPaymentFields errors={errors} prefix="fee" />
        {formError && <Alert>{formError}</Alert>}
        <Button type="submit" loading={busy}>{t('platform:detail.setupFee.submit')}</Button>
      </form>
      {done && <p role="status" className="text-sm font-medium text-success-700">{t('platform:detail.setupFee.done')}</p>}
    </Section>
  );
}

function ExportBox({ company, onDone }: { company: PlatformCompanyRow; onDone: () => void }) {
  const { t } = useTranslation(['platform', 'common']);
  const { forError } = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The API exports only a READ_ONLY or CANCELLED company (D-051, M17-f); a resubscribed one keeps no stale offer (M1).
  // The same shared rule the API applies (`exportAllowed`, M18 T3, audit-carry B3).
  const lapsed = company.status !== null && exportAllowed(company.status);
  const canExport = lapsed && company.exportRequestedAt !== null && !company.exportUsed;
  const canReset = company.exportUsed && lapsed;

  async function fulfil() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const file = await platformPost<DownloadedFile>(`/platform/companies/${company.id}/export`);
      saveFile(file);
      onDone();
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setConfirming(false);
    setBusy(true);
    setError(null);
    try {
      await platformPost(`/platform/companies/${company.id}/export/reset`);
      setMessage(t('platform:detail.exportBox.resetDone'));
      onDone();
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id="export-title" title={t('platform:detail.exportBox.title')}>
      {company.exportRequestedAt && (
        <p className="text-sm text-ink-muted">
          {t('platform:detail.exportBox.requestedAt', { day: dayInZone(company.exportRequestedAt, DEFAULT_TIMEZONE) })}
        </p>
      )}
      {!company.exportRequestedAt && <p className="text-sm text-ink-muted">{t('platform:detail.exportBox.notRequested')}</p>}
      {company.exportUsed && <p className="text-sm text-ink-muted">{t('platform:detail.exportBox.used')}</p>}
      {error && <Alert>{error}</Alert>}
      {message && <p role="status" className="text-sm font-medium text-success-700">{message}</p>}
      <div className="flex flex-wrap gap-2">
        {canExport && <Button loading={busy} onClick={() => void fulfil()}>{t('platform:detail.exportBox.fulfil')}</Button>}
        {canReset && <Button variant="ghost" className="border border-brand-700" disabled={busy} onClick={() => setConfirming(true)}>{t('platform:detail.exportBox.reset')}</Button>}
      </div>
      {confirming && (
        <ConfirmDialog
          id="export-reset"
          title={t('platform:detail.exportBox.resetTitle')}
          body={t('platform:detail.exportBox.resetBody')}
          confirm={t('platform:detail.exportBox.resetConfirm')}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void reset()}
        />
      )}
    </Section>
  );
}

/** M15 (C18, D-123): the company's country, which decides whether its pay form offers M-Pesa. */
function CountryBox({ company, onDone }: { company: PlatformCompanyRow; onDone: () => void }) {
  const { t } = useTranslation(['platform', 'common']);
  const { forError, forIssues } = useErrorText();
  const [value, setValue] = useState(company.country ?? '');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(country: string | null) {
    setFormError(null);
    setDone(false);
    const parsed = platformCompanyCountrySchema.safeParse({ country });
    if (!parsed.success) {
      setFieldError(forIssues(parsed.error.issues)['country']);
      return;
    }
    setFieldError(undefined);
    setBusy(true);
    try {
      const row = await platformPut<PlatformCompanyRow>(`/platform/companies/${company.id}/country`, parsed.data);
      setValue(row.country ?? '');
      setDone(true);
      onDone();
    } catch (error) {
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section id="country-title" title={t('platform:detail.country.title')} hint={t('platform:detail.country.hint')}>
      <p className="text-sm text-ink">
        {company.country ? t('platform:detail.country.current', { country: company.country }) : t('platform:detail.country.unset')}
      </p>
      <form
        className="space-y-3"
        noValidate
        onSubmit={(e) => { e.preventDefault(); void save(westernDigits(value).trim()); }}
      >
        <Field id="company-country" label={t('platform:detail.country.label')} error={fieldError} required>
          <Input name="country" autoComplete="off" maxLength={2} ltr value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        {formError && <Alert>{formError}</Alert>}
        {done && <p role="status" className="text-sm font-semibold text-success-700">{t('platform:detail.country.saved')}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>{t('platform:detail.country.save')}</Button>
          {company.country && (
            <Button variant="ghost" className="border border-brand-700" disabled={busy} onClick={() => void save(null)}>
              {t('platform:detail.country.clear')}
            </Button>
          )}
        </div>
      </form>
    </Section>
  );
}

/**
 * M16 (M15 ruling 36): an unapplied payment's state in the payments table. Unresolved: a Resolve button opening a
 * dialog that asks what was done (the note, required); resolved: the day and the note.
 */
function UnappliedCell({ payment, onDone }: { payment: PlatformPayment; onDone: () => void }) {
  const { t } = useTranslation(['platform', 'common']);
  const { forError, forIssues } = useErrorText();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const noteId = `resolve-note-${payment.id}`;

  function close() {
    setOpen(false);
    setNote('');
    setFieldError(undefined);
    setFormError(null);
  }

  async function submit() {
    setFormError(null);
    const parsed = platformResolvePaymentSchema.safeParse({ note });
    if (!parsed.success) {
      setFieldError(forIssues(parsed.error.issues)['note']);
      return;
    }
    setFieldError(undefined);
    setBusy(true);
    try {
      await platformPost(`/platform/payments/${payment.id}/resolve`, parsed.data);
      close();
      setDone(true);
      onDone();
    } catch (error) {
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  const reason = t('platform:detail.unapplied', { reason: payment.unappliedReason ?? '' });
  if (payment.resolvedAt) {
    return (
      <>
        <span className="block">{reason}</span>
        <span className="block text-ink-muted tabular-nums">{t('platform:detail.resolvedOn', { day: dayInZone(payment.resolvedAt, DEFAULT_TIMEZONE) })}</span>
        {payment.resolvedNote && <span className="block text-ink-muted"><bdi>{payment.resolvedNote}</bdi></span>}
      </>
    );
  }
  return (
    <>
      <span className="block">{reason}</span>
      {done && <span role="status" className="block text-success-700">{t('platform:detail.resolve.done')}</span>}
      <Button variant="ghost" className="mt-1 border border-brand-700" onClick={() => setOpen(true)}>{t('platform:detail.resolve.button')}</Button>
      {open && (
        <Dialog
          open
          onClose={close}
          title={t('platform:detail.resolve.title')}
          footer={
            <>
              <Button variant="ghost" className="min-h-11" disabled={busy} onClick={close}>{t('common:actions.cancel')}</Button>
              <Button className="min-h-11" loading={busy} onClick={() => void submit()}>{t('platform:detail.resolve.confirm')}</Button>
            </>
          }
        >
          <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <p className="text-sm text-ink-muted">{t('platform:detail.resolve.body')}</p>
            <Field id={noteId} label={t('platform:detail.resolve.note')} error={fieldError} required>
              <Input name="note" autoComplete="off" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {formError && <Alert>{formError}</Alert>}
          </form>
        </Dialog>
      )}
    </>
  );
}

export function CompanyDetail() {
  const { t, i18n } = useTranslation(['platform', 'common']);
  const locale = i18n.language as LocaleValue;
  const { id = '' } = useParams();
  const { data, error, reload } = usePlatformLoad<PlatformCompanyDetail>(`/platform/companies/${id}`);
  const day = (iso: string) => dayInZone(iso, DEFAULT_TIMEZONE);
  const kes = (amount: number) => t('platform:kes', { amount: formatInt(amount, locale) });

  return (
    <>
      <Link to="/platform" className="text-sm font-semibold text-brand-700 underline">{t('platform:nav.back')}</Link>
      {error && <Alert>{error}</Alert>}
      {!data && !error && <p className="text-sm text-ink-muted">{t('platform:loading')}</p>}
      {data && (
        <>
          <section aria-labelledby="company-title" className={box}>
            <h1 id="company-title" className="text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink"><bdi>{data.company.name}</bdi></h1>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <div><dt className="inline font-semibold">{t('platform:companies.col.status')}: </dt><dd className="inline">{data.company.status ? t(`platform:status.${data.company.status}`) : t('platform:status.none')}</dd></div>
              <div><dt className="inline font-semibold">{t('platform:companies.col.plan')}: </dt><dd className="inline">{data.company.planId ?? t('platform:none')}{data.company.interval ? ` · ${t(`platform:interval.${data.company.interval}`)}` : ''}</dd></div>
              <div><dt className="inline font-semibold">{t('platform:detail.created')}: </dt><dd className="inline tabular-nums">{day(data.company.createdAt)}</dd></div>
              {data.company.trialEndsAt && <div><dt className="inline font-semibold">{t('platform:detail.trialEnds')}: </dt><dd className="inline tabular-nums">{day(data.company.trialEndsAt)}</dd></div>}
              {data.company.periodEndsAt && <div><dt className="inline font-semibold">{t('platform:detail.periodEnds')}: </dt><dd className="inline tabular-nums">{day(data.company.periodEndsAt)}</dd></div>}
              {data.company.graceEndsAt && <div><dt className="inline font-semibold">{t('platform:detail.graceEnds')}: </dt><dd className="inline tabular-nums">{day(data.company.graceEndsAt)}</dd></div>}
              {data.company.status === 'ACTIVE' && data.company.cancelsAt && <div data-testid="cancels-on"><dt className="inline font-semibold">{t('platform:detail.cancelsOn')}: </dt><dd className="inline tabular-nums">{day(data.company.cancelsAt)}</dd></div>}
              {/* M17: a renewal paid while a cancel was scheduled keeps the click date; show it only once CANCELLED. */}
              {data.company.status === 'CANCELLED' && data.company.cancelledAt && <div data-testid="cancelled-at"><dt className="inline font-semibold">{t('platform:detail.cancelledAt')}: </dt><dd className="inline tabular-nums">{day(data.company.cancelledAt)}</dd></div>}
              <div><dt className="inline font-semibold">{t('platform:companies.col.open')}: </dt><dd className="inline tabular-nums">{kes(data.company.openInvoiceTotalKes)}</dd></div>
            </dl>
            <ul className="list-disc ps-5 text-sm text-ink">
              <li>{t('platform:detail.projects', { active: formatInt(data.counts.activeProjects, locale), total: formatInt(data.counts.projects, locale) })}</li>
              <li>{t('platform:detail.users', { active: formatInt(data.counts.activeUsers, locale), total: formatInt(data.counts.users, locale) })}</li>
              <li>{t('platform:detail.seats', { count: data.counts.seatCapacity })}</li>
            </ul>
          </section>

          <RecordPayment companyId={id} invoices={data.invoices} onDone={reload} />
          <SetupFee companyId={id} onDone={reload} />
          <ExportBox company={data.company} onDone={reload} />
          <CountryBox company={data.company} onDone={reload} />

          <Section id="invoices-title" title={t('platform:detail.invoices')}>
            {data.invoices.length === 0 ? <p className="text-sm text-ink-muted">{t('platform:detail.noInvoices')}</p> : (
              <TableWrap label={t('platform:detail.invoices')}>
                <table aria-labelledby="invoices-title" className="w-full text-sm">
                  <thead><tr className="border-b border-slate-200">
                    <th scope="col" className={th}>{t('platform:detail.col.number')}</th>
                    <th scope="col" className={th}>{t('platform:detail.col.kind')}</th>
                    <th scope="col" className={th}>{t('platform:detail.col.status')}</th>
                    <th scope="col" className={thMoney}>{t('platform:detail.col.amount')}</th>
                    <th scope="col" className={th}>{t('platform:detail.col.date')}</th>
                  </tr></thead>
                  <tbody>
                    {data.invoices.map((i) => (
                      <tr key={i.id} className="border-b border-slate-100 last:border-0">
                        <td className={td} dir="ltr">{i.displayNumber}</td>{/* logical-css-ignore: invoice numbers are direction-fixed */}
                        <td className={td}><bdi>{i.description}</bdi></td>
                        <td className={td}>{t(`platform:invoiceStatus.${i.status}`)}</td>
                        <td className={tdMoney}>{kes(i.amountKes)}</td>
                        <td className={`${td} tabular-nums`}>{day(i.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Section>

          <Section id="payments-title" title={t('platform:detail.payments')}>
            {data.payments.length === 0 ? <p className="text-sm text-ink-muted">{t('platform:detail.noPayments')}</p> : (
              <TableWrap label={t('platform:detail.payments')}>
                <table aria-labelledby="payments-title" className="w-full text-sm">
                  <thead><tr className="border-b border-slate-200">
                    <th scope="col" className={th}>{t('platform:detail.col.date')}</th>
                    <th scope="col" className={thMoney}>{t('platform:detail.col.amount')}</th>
                    <th scope="col" className={th}>{t('platform:detail.col.method')}</th>
                    <th scope="col" className={th}>{t('platform:detail.col.reference')}</th>
                    <th scope="col" className={thMoney}>{t('platform:detail.col.refunded')}</th>
                    <th scope="col" className={th}>{t('platform:detail.col.applied')}</th>
                  </tr></thead>
                  <tbody>
                    {data.payments.map((p) => (
                      <tr key={p.id} className="border-b border-slate-100 last:border-0">
                        <td className={`${td} tabular-nums`}>{day(p.paidAt)}</td>
                        <td className={tdMoney}>{kes(p.amountKes)}</td>
                        <td className={td}>{t(`platform:method.${p.method}`)}</td>
                        <td className={td} dir="ltr">{p.providerRef ?? t('platform:none')}</td>{/* logical-css-ignore: provider references are direction-fixed */}
                        <td className={tdMoney}>{p.refundedKes > 0 ? kes(p.refundedKes) : t('platform:none')}</td>
                        <td className={td}>{p.applied ? t('platform:detail.applied') : <UnappliedCell payment={p} onDone={reload} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Section>

          <PaddleSection paddle={data.paddle} />

          <Section id="events-title-detail" title={t('platform:detail.events')}>
            {data.paymentEvents.length === 0 ? <p className="text-sm text-ink-muted">{t('platform:detail.noEvents')}</p> : (
              <ul className="space-y-1 text-sm">
                {data.paymentEvents.map((e) => (
                  <li key={`${e.provider}:${e.eventId}`} className="tabular-nums">
                    {day(e.receivedAt)} · {e.provider} · <bdi>{e.reference ?? t('platform:none')}</bdi> · {e.outcome}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </>
  );
}
