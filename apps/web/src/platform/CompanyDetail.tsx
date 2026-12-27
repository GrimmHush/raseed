import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import {
  DEFAULT_TIMEZONE,
  InvoiceStatus,
  SubscriptionStatus,
  dayInZone,
  formatInt,
  type LocaleValue,
  type PlatformCompanyDetail,
  type PlatformPaymentEvent,
} from '@raseed/shared';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { BACK_LINK, PageHeader } from '../components/ui/PageHeader';
import { CountryDialog, RecordPaymentDialog, SetupFeeDialog } from './CompanyActions';
import { CompanyExport } from './CompanyExport';
import { InvoicesCard, PaymentsCard } from './CompanyMoney';
import { CompanyStatus, usePlanName } from './CompanyStatus';
import { PaddleSection } from './PaddleSection';
import { usePlatformLoad } from './usePlatformLoad';

type Action = 'payment' | 'fee' | 'country';

const day = (iso: string) => dayInZone(iso, DEFAULT_TIMEZONE);

/** One fact: what it is, above what it says. */
function Fact({ label, testId, children }: { label: string; testId?: string; children: ReactNode }) {
  return (
    <div data-testid={testId} className="min-w-0">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-md font-semibold tabular-nums text-ink">{children}</dd>
    </div>
  );
}

/**
 * One company: who it is and where its subscription stands; what waits for the operator; then its money. What there is
 * none of is left out, and what the operator does (a payment, a setup fee, the country) opens from a button.
 */
export function CompanyDetail() {
  const { t } = useTranslation('platform');
  const { id = '' } = useParams();
  const { data, error, reload } = usePlatformLoad<PlatformCompanyDetail>(`/platform/companies/${id}`);
  const [action, setAction] = useState<Action | null>(null);
  const [notice, setNotice] = useState<{ message: string; tone: 'success' | 'warning' } | null>(null);

  // The button that opened the dialog may be gone (the last open invoice was paid), so the focus goes to the outcome.
  const noticeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (notice) noticeRef.current?.focus(); }, [notice]);

  const open = (next: Action) => { setNotice(null); setAction(next); };
  const close = () => setAction(null);
  const done = (message: string, tone: 'success' | 'warning') => {
    setAction(null);
    setNotice({ message, tone });
    reload();
  };

  return (
    <>
      <Link to="/platform" className={BACK_LINK}>{t('nav.back')}</Link>
      {error && !data && <PageHeader title={t('companies.title')} />}
      {error && <Alert>{error}</Alert>}
      {!data && !error && <LoadingStatus shape="record" />}
      {data && (
        <>
          <PageHeader
            title={<bdi>{data.company.name}</bdi>}
            docTitle={data.company.name}
            subtitle={<CompanyStatus status={data.company.status} />}
            actions={
              <>
                {data.invoices.some((i) => i.status === InvoiceStatus.OPEN) && (
                  <Button onClick={() => open('payment')}>{t('detail.record.title')}</Button>
                )}
                <Button variant="secondary" onClick={() => open('fee')}>{t('detail.setupFee.title')}</Button>
              </>
            }
          />
          {notice && (
            <p ref={noticeRef} tabIndex={-1} role="status" className={`animate-settle rounded-control px-4 py-3 text-md ${notice.tone === 'success' ? 'bg-success-50 text-success-700' : 'bg-warning-50 text-warning-700'}`}>{notice.message}</p>
          )}
          <Facts data={data} onCountry={() => open('country')} />
          <CompanyExport company={data.company} onDone={reload} />
          <Money data={data} onDone={reload} />
          {action === 'payment' && <RecordPaymentDialog companyId={id} invoices={data.invoices} onClose={close} onDone={done} />}
          {action === 'fee' && <SetupFeeDialog companyId={id} onClose={close} onDone={done} />}
          {action === 'country' && <CountryDialog company={data.company} onClose={close} onDone={done} />}
        </>
      )}
    </>
  );
}

function Facts({ data: { company, counts }, onCountry }: { data: PlatformCompanyDetail; onCountry: () => void }) {
  const { t, i18n } = useTranslation('platform');
  const planName = usePlanName();
  const n = (value: number) => formatInt(value, i18n.language as LocaleValue);
  const { status } = company;
  return (
    <Card>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
        <Fact label={t('companies.col.plan')}>{planName(company)}</Fact>
        {company.trialEndsAt && <Fact label={t('detail.trialEnds')}>{day(company.trialEndsAt)}</Fact>}
        {company.periodEndsAt && <Fact label={t('detail.periodEnds')}>{day(company.periodEndsAt)}</Fact>}
        {company.graceEndsAt && <Fact label={t('detail.graceEnds')}>{day(company.graceEndsAt)}</Fact>}
        {status === SubscriptionStatus.ACTIVE && company.cancelsAt && <Fact testId="cancels-on" label={t('detail.cancelsOn')}>{day(company.cancelsAt)}</Fact>}
        {/* M17: a renewal paid while a cancel was scheduled keeps the click date; show it only once CANCELLED. */}
        {status === SubscriptionStatus.CANCELLED && company.cancelledAt && <Fact testId="cancelled-at" label={t('detail.cancelledAt')}>{day(company.cancelledAt)}</Fact>}
        {company.openInvoiceTotalKes > 0 && <Fact label={t('companies.col.open')}>{t('kes', { amount: n(company.openInvoiceTotalKes) })}</Fact>}
        <Fact label={t('detail.projects')}>{t('detail.activeOf', { active: n(counts.activeProjects), total: n(counts.projects) })}</Fact>
        <Fact label={t('detail.users')}>{t('detail.activeOf', { active: n(counts.activeUsers), total: n(counts.users) })}</Fact>
        <Fact label={t('detail.seats')}>{n(counts.seatCapacity)}</Fact>
        <Fact label={t('detail.created')}>{day(company.createdAt)}</Fact>
        <Fact label={t('detail.country.title')}>
          <span className="flex flex-wrap items-center gap-x-3">
            <bdi>{company.country ?? t('detail.country.unset')}</bdi>
            <button type="button" onClick={onCountry} aria-label={t('detail.country.changeLabel')} className="min-h-6 text-sm text-brand-700 underline coarse:-my-2.5 coarse:min-h-11">
              {t('detail.country.change')}
            </button>
          </span>
        </Fact>
      </dl>
    </Card>
  );
}

/** Card payments first (what a company pays with), then invoices and payments in shillings; the events folded away. */
function Money({ data, onDone }: { data: PlatformCompanyDetail; onDone: () => void }) {
  const { t } = useTranslation('platform');
  const { paddle, invoices, payments, paymentEvents } = data;
  const card = paddle.subscription !== null || paddle.payments.length > 0;
  if (!card && invoices.length === 0 && payments.length === 0 && paymentEvents.length === 0) {
    return <Card><EmptyState title={t('detail.noMoney')} /></Card>;
  }
  return (
    <>
      {card && <PaddleSection paddle={paddle} />}
      {invoices.length > 0 && <InvoicesCard invoices={invoices} />}
      {payments.length > 0 && <PaymentsCard payments={payments} onDone={onDone} />}
      {paymentEvents.length > 0 && <PaymentEvents events={paymentEvents} />}
    </>
  );
}

function PaymentEvents({ events }: { events: PlatformPaymentEvent[] }) {
  const { t, i18n } = useTranslation('platform');
  return (
    <details className="rounded-card bg-card px-5 py-2 shadow-card sm:px-7">
      <summary className="min-h-11 cursor-pointer py-2.5 text-md font-semibold text-ink">
        {t('detail.events')} <span className="font-normal text-ink-muted">({formatInt(events.length, i18n.language as LocaleValue)})</span>
      </summary>
      <ul className="divide-y divide-slate-200 pb-2 text-sm">
        {events.map((e) => (
          <li key={`${e.provider}:${e.eventId}`} className="flex flex-wrap gap-x-3 py-2.5 tabular-nums">
            <bdi className="text-ink-muted">{day(e.receivedAt)}</bdi>
            <bdi className="capitalize">{e.provider}</bdi>
            <bdi className="min-w-0 break-words">{e.reference ?? t('none')}</bdi>
            <bdi className="ms-auto text-ink-muted">{e.outcome}</bdi>
          </li>
        ))}
      </ul>
    </details>
  );
}
