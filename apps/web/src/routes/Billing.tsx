import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import {
  BillingInterval,
  CANCEL_NOTE_MAX,
  CANCEL_REASONS,
  DEFAULT_TIMEZONE,
  ERROR_CODES,
  EXTRA_PROJECTS_MAX,
  EXTRA_PROJECTS_PURCHASE_MAX,
  EXTRA_SEATS_PURCHASE_MAX,
  InvoiceKind,
  InvoiceStatus,
  PAGE_LIMIT_DEFAULT,
  PAYMENT_HOLD_MS,
  SubscriptionStatus,
  dayInZone,
  exportAllowed,
  formatInt,
  type BillingIntervalValue,
  type BillingPlan,
  type BillingSummary,
  type CancelReason,
  type Invoice,
  type LocaleValue,
  type PayMethod,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { useSubscription } from '../auth/useSubscription';
import { useLegalStatus } from '../components/shell/LegalStatus';
import { AppShell } from '../components/shell/AppShell';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { westernDigits } from '../components/westernDigits';
import { isolateName, isolateValues } from '../components/isolateName';
import { useDownload } from '../components/useDownload';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { CONTROL_BORDER } from '../components/ui/control';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { PageHeader } from '../components/ui/PageHeader';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';

/**
 * M-Pesa confirmation is polled every 3 s (D-054) for up to 3 minutes: as long as the server's hold
 * (PAYMENT_HOLD_MS, D-123), so the panel never gives up while a second Pay would still be refused.
 */
export const POLL_INTERVAL_MS = 3000;
export const POLL_MAX_TICKS = PAYMENT_HOLD_MS / POLL_INTERVAL_MS;
/** M15 (C21, D-123): every this many ticks (15 s) the poll also asks how the attempt stands, to stop early on a failure. */
export const ATTEMPT_CHECK_EVERY_TICKS = 5;
/** What the pay form offers when the summary does not say (an API from before M15): both, as before. */
const ALL_METHODS: readonly PayMethod[] = ['MPESA', 'CARD'];

/**
 * M17 (M17-e, M17-q): the BILLING_ACTION_UNAVAILABLE reasons with their own copy (`billing:unavailable.<reason>`);
 * any other reason reads the generic error. M18 (O4): `REFUND_ENDED_ACCESS`, an undo after a refund ended access; the
 * undo button stays (the server decides), and the copy says to subscribe again instead.
 */
const UNAVAILABLE_REASONS = new Set(['CANCEL_SCHEDULED', 'CANCEL_NOT_SCHEDULED', 'RENEWAL_PENDING', 'REFUND_ENDED_ACCESS']);

/** A quote the user has seen and not yet confirmed: confirming creates the invoice. */
interface PendingQuote {
  title: string;
  amountText: string;
  confirm: () => Promise<Invoice>;
}

/**
 * D-052: a provider reference is `rsd_<invoice uuid without dashes>_<attempt>`. A card payment returns to
 * `/settings/billing?ref=<reference>` (Paystack appends `trxref` and `reference`, the same value), so the
 * invoice is found from it without another lookup. Anything else names no invoice.
 */
export function invoiceIdFromReference(reference: string | null): string | null {
  const hex = /^rsd_([0-9a-f]{32})_[0-9]+$/i.exec(reference ?? '')?.[1]?.toLowerCase();
  if (!hex) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface DowngradeBlock {
  activeProjects?: number;
  maxProjects?: number | null;
  projects?: { id: string; name: string }[];
  seatOverflows?: { projectId: string; used: number; total: number }[];
}

/** Management's billing page (D-054). It shows and starts; every rule is the server's. */
export function Billing() {
  const { t, i18n } = useTranslation(['billing', 'common']);
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { session } = useAuth();
  const { forError } = useErrorText();
  const { refetch: refetchSubscription, timeZone } = useSubscription();
  // M17b: a cancel or undo changes which terms banner applies (O2), so the terms status is read again.
  const { reload: reloadLegalStatus } = useLegalStatus();

  const [plans, setPlans] = useState<BillingPlan[] | null>(null);
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  // M15 Task 13 (C12, D-129): invoices are read a page at a time, newest first; null once the last page is in.
  const [invoiceCursor, setInvoiceCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Bumped by each full read: a page asked for before it is dropped, so it never lands after a fresh first page.
  const invoiceReads = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<DowngradeBlock | null>(null);
  const [pending, setPending] = useState<PendingQuote | null>(null);
  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  const invoicePdf = useDownload({ allowWhenReadOnly: true });
  // T16 minor: the invoice whose PDF is being fetched, so only its own button shows busy.
  const [pdfInvoiceId, setPdfInvoiceId] = useState<string | null>(null);
  // I1: opened from a provider's return, the panel starts in the polling phase (the payment is in flight).
  const [returning, setReturning] = useState(false);
  const [params, setParams] = useSearchParams();
  const returnRef = params.get('ref') ?? params.get('reference');
  const [busy, setBusy] = useState(false);
  const [renewInterval, setRenewInterval] = useState<BillingIntervalValue | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [qtyError, setQtyError] = useState<string | null>(null);
  const [typedName, setTypedName] = useState('');
  // M18 (O7, D-168): why the company cancels, both optional; the note is trimmed and sent only when not blank.
  const [cancelReason, setCancelReason] = useState<CancelReason | null>(null);
  const [cancelNote, setCancelNote] = useState('');
  const [projQty, setProjQty] = useState('1');
  const [projQtyError, setProjQtyError] = useState(false);
  const [projSet, setProjSet] = useState<string | null>(null);
  const [projSetError, setProjSetError] = useState<string | null>(null);

  const signedIn = session !== null;
  const load = useCallback(async () => {
    invoiceReads.current += 1;
    try {
      const [p, s, i] = await Promise.all([api.billingPlans(), api.billingSummary(), api.billingInvoicePage({ limit: PAGE_LIMIT_DEFAULT })]);
      setPlans(p.plans);
      setSummary(s);
      setInvoices(i.invoices);
      setInvoiceCursor(i.nextCursor);
      setLoadError(null);
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError]);

  /** The next page of invoices, appended below the ones shown. */
  const loadMoreInvoices = useCallback(async () => {
    if (invoiceCursor === null) return;
    const read = invoiceReads.current;
    setLoadingMore(true);
    try {
      const page = await api.billingInvoicePage({ limit: PAGE_LIMIT_DEFAULT, cursor: invoiceCursor });
      if (read !== invoiceReads.current) return;
      setInvoices((current) => [...current, ...page.invoices]);
      setInvoiceCursor(page.nextCursor);
      setActionError(null);
    } catch (error) {
      setActionError(forError(error));
    } finally {
      setLoadingMore(false);
    }
  }, [api, forError, invoiceCursor]);
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  // I1: back from the card page. Once the invoices are read, open the one the reference names, polling until
  // it is PAID (then `onPaid` re-reads the summary and /me). The query is dropped so a reload does not reopen it.
  // M15 Task 13 fix round 1 (M3): the list holds one page, so an invoice older than it is looked up among the
  // summary's open invoices, then read on its own.
  useEffect(() => {
    if (!returnRef || !summary) return;
    const id = invoiceIdFromReference(returnRef);
    const target = id ? (invoices.find((inv) => inv.id === id) ?? summary.openInvoices.find((inv) => inv.id === id)) : undefined;
    if (target) {
      setPayTarget(target);
      setReturning(true);
    } else if (id) {
      // An unknown or foreign id answers 404: nothing opens, as before.
      api.billingInvoice(id).then(
        (found) => { setPayTarget(found); setReturning(true); },
        () => undefined,
      );
    }
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const key of ['ref', 'reference', 'trxref']) next.delete(key);
      return next;
    }, { replace: true });
  }, [api, returnRef, summary, invoices, setParams]);

  const reloadAfterPayment = useCallback(async () => {
    await load();
    await refetchSubscription();
  }, [load, refetchSubscription]);

  if (!session) return null;

  const kes = (amount: number) => t('billing:kes', { amount: formatInt(amount, locale) });
  const priceCell = (amountKes: number, amountUsd: number) => (
    <>
      {kes(amountKes)}
      <span className="block text-xs text-ink-subtle"><bdi>{t('billing:usdApprox', { amount: formatInt(amountUsd, locale) })}</bdi></span>
    </>
  );
  const day = (iso: string) => dayInZone(iso, timeZone ?? session.company.timezone ?? DEFAULT_TIMEZONE);
  const planName = (id: string) => t(`billing:plans.${id}`);

  /** Runs one billing call: clears old messages, shows a translated error. */
  async function act(run: () => Promise<void>) {
    setActionError(null);
    setBlocked(null);
    setBusy(true);
    try {
      await run();
    } catch (error) {
      if (error instanceof ApiError && error.code === ERROR_CODES.PLAN_DOWNGRADE_BLOCKED) {
        setBlocked((error.details ?? {}) as DowngradeBlock);
      }
      const reason = error instanceof ApiError && error.code === ERROR_CODES.BILLING_ACTION_UNAVAILABLE ? error.details?.reason : undefined;
      setActionError(typeof reason === 'string' && UNAVAILABLE_REASONS.has(reason) ? t(`billing:unavailable.${reason}`) : forError(error));
    } finally {
      setBusy(false);
    }
  }

  const offerInvoice = (invoice: Invoice) => {
    setPending(null);
    setReturning(false);
    setPayTarget(invoice);
    void load();
  };

  const choosePlan = (planId: BillingPlan['id']) =>
    act(async () => {
      setSummary(await api.billingChangePlan({ planId }));
      await refetchSubscription();
    });

  const quoteUpgrade = (planId: BillingPlan['id']) =>
    act(async () => {
      const quote = await api.billingQuote({ kind: InvoiceKind.UPGRADE, planId });
      setPending({
        title: t('billing:quote.upgradeTitle', { plan: planName(planId) }),
        amountText: t('billing:quote.upgradeAmount', { amount: kes(quote.amountKes) }),
        confirm: () => api.billingUpgrade({ planId }),
      });
    });

  const checkout = (planId: BillingPlan['id'], interval: BillingIntervalValue) =>
    act(async () => {
      offerInvoice(await api.billingCheckout({ planId, interval }));
    });

  const quoteSeats = (projectId: string, name: string) => {
    const count = Number(westernDigits(qty[projectId] ?? '1').trim());
    if (!Number.isInteger(count) || count < 1 || count > EXTRA_SEATS_PURCHASE_MAX) {
      setQtyError(projectId);
      return Promise.resolve();
    }
    setQtyError(null);
    return act(async () => {
      const quote = await api.billingQuote({ kind: InvoiceKind.EXTRA_SEAT, projectId, qty: count });
      setPending({
        title: t('billing:quote.seatsTitle', { count, name }),
        amountText: t('billing:quote.seatsAmount', { amount: kes(quote.amountKes) }),
        confirm: () => api.billingBuyExtraSeats({ projectId, qty: count }),
      });
    });
  };

  const quoteProjects = () => {
    const count = Number(westernDigits(projQty).trim());
    if (!Number.isInteger(count) || count < 1 || count > EXTRA_PROJECTS_PURCHASE_MAX) {
      setProjQtyError(true);
      return Promise.resolve();
    }
    setProjQtyError(false);
    return act(async () => {
      const quote = await api.billingQuote({ kind: InvoiceKind.EXTRA_PROJECT, qty: count });
      setPending({
        title: t('billing:quote.projectsTitle', { count }),
        amountText: t('billing:quote.projectsAmount', { amount: kes(quote.amountKes) }),
        confirm: () => api.billingBuyExtraProjects(count),
      });
    });
  };

  /** Saves the purchased count: any value while TRIALING, lowering only afterwards (the server decides). */
  const saveProjects = (value: number | null, limit: number, message: string) => {
    if (value === null || !Number.isInteger(value) || value < 0 || value > limit) {
      setProjSetError(message);
      return Promise.resolve();
    }
    setProjSetError(null);
    return act(async () => {
      await api.billingSetExtraProjects(value);
      setProjSet(null);
      await load();
    });
  };

  const confirmPending = () =>
    act(async () => {
      if (pending) offerInvoice(await pending.confirm());
    });

  const cancelSubscription = () =>
    act(async () => {
      const note = cancelNote.trim();
      setSummary(await api.billingCancel({ ...(cancelReason ? { reason: cancelReason } : {}), ...(note ? { note } : {}) }));
      setTypedName('');
      setCancelReason(null);
      setCancelNote('');
      await refetchSubscription();
      await reloadLegalStatus();
    });

  const undoCancel = () =>
    act(async () => {
      setSummary(await api.billingUndoCancel());
      await refetchSubscription();
      await reloadLegalStatus();
    });

  const requestExport = () =>
    act(async () => {
      setSummary(await api.billingRequestExport());
    });

  if (loadError) {
    return (
      <Shell title={t('billing:page.title')}>
        <Alert>{loadError}</Alert>
        <Button variant="ghost" onClick={() => void load()}>{t('common:actions.retry')}</Button>
      </Shell>
    );
  }
  if (!summary || !plans) {
    return <Shell title={t('billing:page.title')}><p className="text-ink-muted">{t('billing:page.loading')}</p></Shell>;
  }

  const sub = summary.subscription;
  const status = sub.status;
  const interval = renewInterval ?? sub.interval;
  const current = plans.find((p) => p.id === sub.planId) ?? summary.plan;
  const endDate =
    status === SubscriptionStatus.TRIALING ? { label: t('billing:summary.trialEnds'), value: sub.trialEndsAt }
    : status === SubscriptionStatus.GRACE ? { label: t('billing:summary.graceEnds'), value: sub.graceEndsAt }
    : { label: t('billing:summary.periodEnd'), value: sub.periodEndsAt };
  const cancelled = status === SubscriptionStatus.CANCELLED;
  const readOnly = status === SubscriptionStatus.READ_ONLY;
  // O1 (M17-d): a cancel on ACTIVE is scheduled for the period end; full access until then. Absent on an older API.
  const cancelsAt = status === SubscriptionStatus.ACTIVE ? (sub.cancelsAt ?? null) : null;
  const trialing = status === SubscriptionStatus.TRIALING;
  const active = status === SubscriptionStatus.ACTIVE;
  // D-051: checkout is allowed in every status; from CANCELLED it restores ACTIVE.
  const lapsed = status === SubscriptionStatus.GRACE || status === SubscriptionStatus.READ_ONLY || cancelled;
  // I3 (D-050): an open renewal invoice is paid, not replaced -- its M-Pesa prompt may already be on a phone.
  const openRenewal = summary.openInvoices.find((inv) => inv.kind === InvoiceKind.SUBSCRIPTION && inv.status === InvoiceStatus.OPEN) ?? null;
  const openPay = (invoice: Invoice) => { setReturning(false); setPayTarget(invoice); };

  return (
    <Shell title={t('billing:page.title')}>
      {actionError && <Alert>{actionError}</Alert>}

      {payTarget && (
        <PayPanel
          key={`${payTarget.id}:${returning ? 'return' : 'pay'}`}
          invoice={payTarget}
          kes={kes}
          methods={summary.paymentMethods ?? ALL_METHODS}
          returning={returning}
          onClose={() => { setPayTarget(null); setReturning(false); }}
          onPaid={reloadAfterPayment}
        />
      )}

      <Card title={t('billing:summary.title')} className="space-y-3">
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          <Item label={t('billing:summary.status')} testId="billing-status">
            <Badge tone={status === SubscriptionStatus.ACTIVE ? 'success' : status === SubscriptionStatus.TRIALING ? 'info' : status === SubscriptionStatus.GRACE ? 'warning' : 'danger'}>
              {t(`billing:status.${status}`)}
            </Badge>
            {sub.daysLeft !== null && <> · <span>{t('billing:daysLeft', { count: sub.daysLeft })}</span></>}
          </Item>
          <Item label={t('billing:summary.plan')} testId="billing-plan">
            {planName(sub.planId)} · {t(`billing:interval.${sub.interval}`)}
          </Item>
          {endDate.value && <Item label={endDate.label} testId="billing-period-end">{day(endDate.value)}</Item>}
          <Item label={t('billing:summary.projects')} testId="billing-projects">
            {summary.usage.projects.max === null
              ? t('billing:summary.projectsUnlimited', { used: formatInt(summary.usage.projects.used, locale) })
              : t('billing:summary.projectsUsage', {
                used: formatInt(summary.usage.projects.used, locale),
                max: formatInt(summary.usage.projects.max, locale),
              })}
          </Item>
        </dl>
        <div>
          <h3 className="text-sm font-semibold text-ink">{t('billing:summary.seats')}</h3>
          <ul className="mt-1 space-y-1 text-sm text-ink">
            {summary.usage.seats.map((seat) => (
              <li key={seat.projectId}>
                <bdi>{seat.name}</bdi>: {t('billing:summary.seatUsage', { count: seat.total, used: formatInt(seat.used, locale), total: formatInt(seat.total, locale) })}
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <Card title={t('billing:renew.title')} className="space-y-3">
        <p className="text-sm text-ink-muted">{t('billing:renew.body')}</p>
        {openRenewal && (
          <div className="space-y-2 rounded-lg border border-brand-200 bg-brand-50 p-3">
            <p className="text-sm text-ink">
              {t('billing:renew.openInvoice', { number: openRenewal.displayNumber, amount: kes(openRenewal.amountKes) })}
            </p>
            <Button
              aria-label={t('billing:renew.payOpenLabel', { number: openRenewal.displayNumber })}
              onClick={() => openPay(openRenewal)}
            >
              {t('billing:invoices.pay')}
            </Button>
          </div>
        )}
        <IntervalSelect value={interval} onChange={setRenewInterval} label={t('billing:renew.interval')} />
        <Button
          variant={openRenewal ? 'ghost' : undefined}
          loading={busy}
          onClick={() => void checkout(sub.planId, interval)}
        >
          {t('billing:actions.renewNow')}
        </Button>
      </Card>

      {pending && (
        <Card title={pending.title} className="space-y-3 !border-brand-300">
          <p className="text-ink">{pending.amountText}</p>
          <p className="text-sm text-ink-muted">{t('billing:vatNote')}</p>
          <p className="text-sm text-ink-muted">{t('billing:refundRule')}</p>
          <div className="flex flex-wrap gap-2">
            <Button writes loading={busy} onClick={() => void confirmPending()}>{t('billing:quote.confirm')}</Button>
            <Button variant="ghost" onClick={() => setPending(null)}>{t('billing:quote.dismiss')}</Button>
          </div>
        </Card>
      )}

      <Card title={t('billing:table.title')} className="space-y-3">
        <ReadOnlyReason />
        {blocked && <DowngradeBlocked block={blocked} summary={summary} />}
        <TableWrap label={t('billing:table.title')}>
          <table className={TABLE}>
            <caption className="sr-only">{t('billing:table.title')}</caption>
            <thead>
              <tr>
                <th scope="col" className={TH}>{t('billing:table.plan')}</th>
                <th scope="col" className={TH_NUM}>{t('billing:table.monthly')}</th>
                <th scope="col" className={TH_NUM}>{t('billing:table.annual')}</th>
                <th scope="col" className={TH_NUM}>{t('billing:table.projects')}</th>
                <th scope="col" className={TH_NUM}>{t('billing:table.seats')}</th>
                <th scope="col" className={TH_NUM}>{t('billing:table.extraSeat')}</th>
                <th scope="col" className={TH_NUM}>{t('billing:table.extraProject')}</th>
                <th scope="col" className={TH}><span className="sr-only">{t('billing:table.actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => {
                const isCurrent = plan.id === sub.planId;
                const larger = plan.monthlyPriceKes > current.monthlyPriceKes;
                return (
                  <tr key={plan.id}>
                    <th scope="row" className={`${TD} text-start font-semibold`}>
                      {planName(plan.id)}
                      {isCurrent && <span className="ms-2"><Badge tone="info">{t('billing:table.current')}</Badge></span>}
                    </th>
                    <td className={TD_NUM}>{priceCell(plan.monthlyPriceKes, plan.monthlyPriceUsd)}</td>
                    <td className={TD_NUM}>{priceCell(plan.annualPriceKes, plan.annualPriceUsd)}</td>
                    <td className={TD_NUM}>{plan.maxProjects === null ? t('billing:table.unlimited') : formatInt(plan.maxProjects, locale)}</td>
                    <td className={TD_NUM}>{formatInt(plan.seatsPerProject, locale)}</td>
                    <td className={TD_NUM}>{priceCell(plan.extraSeatPriceKes, plan.extraSeatPriceUsd)}</td>
                    <td className={TD_NUM}>{priceCell(plan.extraProjectPriceKes, plan.extraProjectPriceUsd)}</td>
                    <td className={TD}>
                      {trialing && !isCurrent && (
                        <Button writes loading={busy} onClick={() => void choosePlan(plan.id)}>{t('billing:actions.choose')}</Button>
                      )}
                      {active && !isCurrent && larger && (
                        <Button writes loading={busy} onClick={() => void quoteUpgrade(plan.id)}>{t('billing:actions.upgrade')}</Button>
                      )}
                      {active && !isCurrent && !larger && (
                        <Button writes variant="ghost" loading={busy} onClick={() => void choosePlan(plan.id)}>{t('billing:actions.downgrade')}</Button>
                      )}
                      {lapsed && (
                        <Button loading={busy} onClick={() => void checkout(plan.id, interval)}>{t('billing:actions.renewPlan')}</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
        <p className="text-sm text-ink-muted">{t('billing:vatNote')}</p>
      </Card>

      {(trialing || active) && (
        <Card title={t('billing:seats.title')} className="space-y-3">
          {trialing && <p className="text-sm text-ink">{t('billing:seats.trialNote')}</p>}
          {active && (
            <>
              <p className="text-sm text-ink-muted">{t('billing:seats.price', { price: kes(current.extraSeatPriceKes) })}</p>
              <ReadOnlyReason />
              <ul className="space-y-3">
                {summary.usage.seats.map((seat) => (
                  <li key={seat.projectId} className="flex flex-wrap items-end gap-3">
                    <span className="min-w-40 font-semibold"><bdi>{seat.name}</bdi></span>
                    <div className="w-40">
                      <Field
                        id={`seat-qty-${seat.projectId}`}
                        label={t('billing:seats.qty', { name: seat.name })}
                        error={qtyError === seat.projectId ? t('billing:seats.qtyInvalid', { max: EXTRA_SEATS_PURCHASE_MAX }) : undefined}
                      >
                        <Input
                          inputMode="numeric"
                          value={qty[seat.projectId] ?? '1'}
                          onChange={(e) => setQty((q) => ({ ...q, [seat.projectId]: e.target.value }))}
                        />
                      </Field>
                    </div>
                    <Button
                      writes
                      loading={busy}
                      aria-label={t('billing:seats.buyLabel', { name: seat.name })}
                      onClick={() => void quoteSeats(seat.projectId, seat.name)}
                    >
                      {t('billing:seats.buy')}
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      <Card title={t('billing:extraProjects.title')} className="space-y-3">
        <p className="text-sm text-ink-muted">{t('billing:extraProjects.price', { price: kes(current.extraProjectPriceKes) })}</p>
        <p className="text-sm font-semibold text-ink">{t('billing:extraProjects.purchased', { n: formatInt(sub.extraProjects, locale) })}</p>
        {trialing && <p className="text-sm text-ink">{t('billing:extraProjects.trialNote')}</p>}
        <ReadOnlyReason />
        {active && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-40">
              <Field
                id="project-qty"
                label={t('billing:extraProjects.qty')}
                error={projQtyError ? t('billing:extraProjects.qtyInvalid', { max: EXTRA_PROJECTS_PURCHASE_MAX }) : undefined}
              >
                <Input inputMode="numeric" value={projQty} onChange={(e) => setProjQty(e.target.value)} />
              </Field>
            </div>
            <Button writes loading={busy} aria-label={t('billing:extraProjects.buyLabel')} onClick={() => void quoteProjects()}>
              {t('billing:extraProjects.buy')}
            </Button>
          </div>
        )}
        {(trialing || sub.extraProjects > 0) && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-40">
                <Field
                  id="project-set"
                  label={t(trialing ? 'billing:extraProjects.setLabel' : 'billing:extraProjects.lowerLabel')}
                  error={projSetError ?? undefined}
                >
                  <Input inputMode="numeric" value={projSet ?? String(sub.extraProjects)} onChange={(e) => setProjSet(e.target.value)} />
                </Field>
              </div>
              <Button
                loading={busy}
                onClick={() => {
                  const raw = westernDigits(projSet ?? String(sub.extraProjects)).trim();
                  const value = /^[0-9]+$/.test(raw) ? Number(raw) : null;
                  const limit = trialing ? EXTRA_PROJECTS_MAX : sub.extraProjects;
                  void saveProjects(value, limit, t(trialing ? 'billing:extraProjects.setInvalid' : 'billing:extraProjects.lowerInvalid', { max: limit }));
                }}
              >
                {t(trialing ? 'billing:extraProjects.save' : 'billing:extraProjects.lower')}
              </Button>
            </div>
            {!trialing && <p className="text-xs text-ink-subtle">{t('billing:extraProjects.lowerNote')}</p>}
          </div>
        )}
      </Card>

      <Card title={t('billing:invoices.title')} className="space-y-3">
        {invoices.length === 0 ? (
          <p className="text-sm text-ink-muted">{t('billing:invoices.none')}</p>
        ) : (
          <TableWrap label={t('billing:invoices.title')}>
            <table className={TABLE}>
              <caption className="sr-only">{t('billing:invoices.title')}</caption>
              <thead>
                <tr>
                  <th scope="col" className={TH}>{t('billing:invoices.number')}</th>
                  <th scope="col" className={TH}>{t('billing:invoices.description')}</th>
                  <th scope="col" className={TH}>{t('billing:invoices.date')}</th>
                  <th scope="col" className={TH_NUM}>{t('billing:invoices.amount')}</th>
                  <th scope="col" className={TH}>{t('billing:invoices.status')}</th>
                  <th scope="col" className={TH} />
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <th scope="row" className={`${TD} text-start font-semibold`}><bdi>{inv.displayNumber}</bdi></th>
                    <td className={TD}><bdi>{inv.description}</bdi></td>
                    <td className={TD}>{day(inv.createdAt)}</td>
                    <td className={TD_NUM}>{kes(inv.amountKes)}</td>
                    <td className={TD}>
                      <Badge tone={inv.status === InvoiceStatus.PAID ? 'success' : inv.status === InvoiceStatus.OPEN ? 'warning' : 'neutral'}>
                        {t(`billing:invoices.status_${inv.status}`)}
                      </Badge>
                    </td>
                    <td className={TD}>
                      <div className="flex flex-wrap gap-2">
                        {inv.status === InvoiceStatus.OPEN && (
                          <Button aria-label={t('billing:invoices.payLabel', { number: inv.displayNumber })} onClick={() => openPay(inv)}>
                            {t('billing:invoices.pay')}
                          </Button>
                        )}
                        {/* C20 (D-131): every invoice as a PDF. P-b: open to a read-only company, so not gated on writing. */}
                        <Button
                          variant="ghost"
                          aria-label={t('billing:invoices.pdfLabel', { number: inv.displayNumber })}
                          loading={invoicePdf.busy && pdfInvoiceId === inv.id}
                          disabled={invoicePdf.busy}
                          onClick={() => {
                            setPdfInvoiceId(inv.id);
                            void invoicePdf.run(() => api.downloadInvoicePdf(inv.id));
                          }}
                        >
                          {t('billing:invoices.pdf')}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {invoicePdf.error && <Alert>{invoicePdf.error}</Alert>}
        {invoiceCursor && (
          <Button variant="ghost" className="min-h-11" loading={loadingMore} onClick={() => void loadMoreInvoices()}>{t('billing:invoices.more')}</Button>
        )}
      </Card>

      {cancelsAt && (
        <Card title={t('billing:cancel.title')} className="space-y-3">
          <p data-testid="cancel-scheduled" className="text-sm text-ink">
            {isolateValues(t, 'billing:cancel.scheduled', { date: <bdi className="tabular-nums">{day(cancelsAt)}</bdi> })}
          </p>
          <Button loading={busy} onClick={() => void undoCancel()}>{t('billing:cancel.undo')}</Button>
        </Card>
      )}

      {!cancelled && !cancelsAt && (
        <Card title={t('billing:cancel.title')} className="space-y-3">
          <p className="text-sm text-ink-muted">
            {/* O1: only ACTIVE with a period end keeps access to a date; the trial, grace and read-only end at once. */}
            {active && sub.periodEndsAt
              ? isolateValues(t, 'billing:cancel.warning', { date: <bdi className="tabular-nums">{day(sub.periodEndsAt)}</bdi> })
              : t('billing:cancel.warningNow')}
          </p>
          <fieldset className="space-y-1">
            <legend className="mb-1 text-sm font-semibold text-ink">{t('billing:cancel.reasonLegend')}</legend>
            {CANCEL_REASONS.map((r) => (
              <label key={r} className="flex min-h-11 items-center gap-2 text-sm text-ink">
                <input type="radio" name="cancel-reason" value={r} checked={cancelReason === r} onChange={() => setCancelReason(r)} />
                {t(`billing:cancel.reasons.${r}`)}
              </label>
            ))}
            {/* M18 (T4 review): a way back to no reason once one was picked; it sends none, it is not a code. */}
            <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
              <input type="radio" name="cancel-reason" value="" checked={cancelReason === null} onChange={() => setCancelReason(null)} />
              {t('billing:cancel.noReason')}
            </label>
          </fieldset>
          <div className="space-y-1.5">
            <label htmlFor="cancel-note" className="block text-sm font-semibold text-ink-muted">{t('billing:cancel.noteLabel')}</label>
            <textarea
              id="cancel-note"
              dir="auto"
              rows={3}
              maxLength={CANCEL_NOTE_MAX}
              value={cancelNote}
              onChange={(e) => setCancelNote(e.target.value)}
              aria-describedby="cancel-note-hint"
              className={`w-full rounded-control border ${CONTROL_BORDER} bg-white p-2 text-sm`}
            />
            <p id="cancel-note-hint" className="text-xs text-ink-subtle">{t('billing:cancel.noteHint', { max: CANCEL_NOTE_MAX })}</p>
          </div>
          <Field id="cancel-confirm" label={t('billing:cancel.confirmLabel', { name: session.company.name })}>
            <Input value={typedName} onChange={(e) => setTypedName(e.target.value)} autoComplete="off" />
          </Field>
          <Button
            loading={busy}
            disabled={typedName.trim() !== session.company.name}
            onClick={() => void cancelSubscription()}
          >
            {t('billing:cancel.button')}
          </Button>
        </Card>
      )}

      {exportAllowed(status) && (
        <Card title={t('billing:export.title')} className="space-y-3">
          {sub.exportUsed ? (
            <p className="text-sm text-ink">{t('billing:export.used')}</p>
          ) : sub.exportRequestedAt ? (
            <p className="text-sm text-ink">{t('billing:export.requested')}</p>
          ) : (
            <>
              <p className="text-sm text-ink-muted">{t(readOnly ? 'billing:export.introReadOnly' : 'billing:export.intro')}</p>
              <Button loading={busy} onClick={() => void requestExport()}>{t('billing:export.request')}</Button>
            </>
          )}
        </Card>
      )}
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <AppShell>
      <main id="main" className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6">
        <PageHeader title={title} />
        {children}
      </main>
    </AppShell>
  );
}

function Item({ label, testId, children }: { label: string; testId: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold text-ink-subtle">{label}</dt>
      <dd data-testid={testId} className="text-ink">{children}</dd>
    </div>
  );
}

function IntervalSelect({ value, onChange, label }: { value: BillingIntervalValue; onChange: (v: BillingIntervalValue) => void; label: string }) {
  const { t } = useTranslation('billing');
  return (
    <Field id="renew-interval" label={label}>
      {/* Field wires id and aria into a single control; a select takes the same two props. */}
      <IntervalControl value={value} onChange={onChange} options={Object.values(BillingInterval).map((i) => ({ value: i, label: t(`interval.${i}`) }))} />
    </Field>
  );
}

interface IntervalControlProps {
  id?: string;
  invalid?: boolean;
  'aria-describedby'?: string;
  value: BillingIntervalValue;
  onChange: (v: BillingIntervalValue) => void;
  options: { value: BillingIntervalValue; label: string }[];
}

function IntervalControl({ id, invalid, options, value, onChange, ...aria }: IntervalControlProps) {
  return (
    <select
      id={id}
      aria-invalid={invalid || undefined}
      value={value}
      onChange={(e) => onChange(e.target.value as BillingIntervalValue)}
      className={`w-full rounded-lg border ${CONTROL_BORDER} px-3 py-2.5 text-start text-base sm:w-56`}
      {...aria}
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** D-051: the smaller plan does not fit; the lists come from the error details, the words from the locale. */
function DowngradeBlocked({ block, summary }: { block: DowngradeBlock; summary: BillingSummary }) {
  const { t, i18n } = useTranslation(['billing', 'errors']);
  const locale = i18n.language as LocaleValue;
  const nameOf = (projectId: string) => summary.usage.seats.find((s) => s.projectId === projectId)?.name ?? projectId;
  return (
    <div data-testid="downgrade-blocked" className="space-y-2 rounded-lg border border-warning-700/30 bg-warning-50 p-3 text-sm text-warning-700">
      <p>{t('errors:PLAN_DOWNGRADE_BLOCKED')}</p>
      {block.activeProjects !== undefined && block.maxProjects != null && (
        <p>{t('billing:downgrade.projectsCount', { count: block.activeProjects, active: formatInt(block.activeProjects, locale), max: formatInt(block.maxProjects, locale) })}</p>
      )}
      {(block.projects?.length ?? 0) > 0 && (
        <ul aria-label={t('billing:downgrade.projectsList')} className="list-disc ps-5">
          {block.projects?.map((p) => <li key={p.id}>{p.name}</li>)}
        </ul>
      )}
      {(block.seatOverflows?.length ?? 0) > 0 && (
        <ul aria-label={t('billing:downgrade.seatsList')} className="list-disc ps-5">
          {block.seatOverflows?.map((o) => (
            <li key={o.projectId}>
              {/* Final review M9: the project name isolated, as everywhere else on the page. */}
              {isolateName(t, 'billing:downgrade.seatOver', nameOf(o.projectId), { count: o.used, used: formatInt(o.used, locale), total: formatInt(o.total, locale) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Phase = 'form' | 'waiting' | 'paid' | 'timeout' | 'failed';

/**
 * Pays one OPEN invoice: M-Pesa (phone, then waits and polls) or card (redirects). Open to a read-only company (D-049).
 * M15 (C18, C21, D-123): the methods come from the summary (M-Pesa is absent for a company outside Kenya); while
 * waiting, every 5th tick also asks the attempt route, and a FAILED answer stops the wait with the provider's reason.
 */
function PayPanel({ invoice, kes, methods, returning = false, onClose, onPaid }: {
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
