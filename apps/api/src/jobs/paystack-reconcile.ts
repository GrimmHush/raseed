import { Injectable, Logger } from '@nestjs/common';
import { parseProviderReference } from '../billing/payments.service';
import { PaymentProviderRegistry } from '../billing/providers/provider.registry';
import type { PaymentProvider, ProviderTransaction } from '../billing/providers/payment-provider';
import { Clock } from '../common/clock';
import { getErrorReporter } from '../common/errors/error-reporter';
import { PlatformDirectoryService } from '../platform/platform-directory.service';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { EVENT_ITEM_CAP, LOG_LINE_CAP, summarizeFindings } from './finding-summary';
import type { JobCallState, JobCompanyResult, JobRunContext, JobRunner } from './job-runner';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** The provider list each call reads: the last 48 h (audit-13 task 3), so the daily run overlaps the one before. */
export const PAYSTACK_WINDOW_MS = 48 * HOUR_MS;
/**
 * RECORDED_NOT_PAID is judged only for a webhook payment paid, and whose attempt was started, at least this long after
 * the window opens. Paystack's list may date a transaction by when it was created or when it was paid; the attempt row
 * is written just before the provider call (Paystack's created date, near enough) and `paidAt` is Paystack's paid
 * date, so a payment past both edges is in the list whichever date it filters by. A payment with neither inside (a
 * card checkout opened two days before it was paid) is never judged: no false alarm, at the cost of not checking it.
 */
export const PAYSTACK_EDGE_MS = HOUR_MS;
/**
 * Money this recent is not judged either way yet: a success at Paystack paid in the last 10 minutes may have its
 * webhook still in flight (no PAID_NOT_RECORDED), and a payment that recent may have been PENDING when the list was
 * read (no RECORDED_NOT_PAID). The next day's run judges both. Judged span: 48 h - 1 h - 10 min, more than a day.
 */
export const PAYSTACK_SETTLE_MS = 10 * MINUTE_MS;

/**
 * An unapplied payment is a finding (alerting the reconcile heartbeat) only while it was recorded less than this long
 * before the list was read: about two daily runs (fix round 1 ruling). Older ones are one informational line per
 * company and run, never counted: `PAYMENT_UNAPPLIED` rows are append-only, so counting them for ever would keep the
 * heartbeat failed and hide new findings. A payment a platform admin resolved (`POST /platform/payments/:id/resolve`,
 * M16, M15 ruling 36) is neither a finding nor on that line, whatever its age.
 */
export const UNAPPLIED_ALERT_MS = 48 * HOUR_MS;

export type PaystackFindingKind = 'PAID_NOT_RECORDED' | 'AMOUNT_MISMATCH' | 'UNAPPLIED' | 'RECORDED_NOT_PAID' | 'UNKNOWN_REFERENCE';

/** One mismatch: ids and references only (never an amount, a name or a phone number). */
export interface PaystackFinding {
  kind: PaystackFindingKind;
  reference?: string;
  paymentId?: string;
  invoiceId?: string;
}

/** A `payments` row of the company as the comparison reads it. */
export interface ReconcilePayment {
  paymentId: string;
  providerRef: string;
  amountKes: number;
  paidAt: Date;
  /** Recorded from the active provider's signed webhook (`provider` is its id, `providerEventId` set). */
  webhook: boolean;
  /** When the company's attempt with this reference was created; null when there is none. */
  attemptCreatedAt: Date | null;
  /** M17c (C8): the KES refunded against this payment on record (`payment_refunds`); 0 when omitted. */
  refundedKes?: number;
}

/** A payment of the company that did not apply, and when its `PAYMENT_UNAPPLIED` row (the payment's own transaction) was written. */
export interface UnappliedPayment {
  paymentId: string;
  invoiceId: string;
  recordedAt: Date;
  /** A platform admin resolved it (a `PAYMENT_UNAPPLIED_RESOLVED` platform audit row names it): never counted or listed. */
  resolved?: boolean;
}

/** The provider list's window: `[from, to]`, `to` being when it was read. */
export interface ReconcileWindow {
  from: Date;
  to: Date;
}

/** What one company's comparison found: the findings (counted, alerted) and two informational lists (never counted). */
export interface PaystackComparison {
  findings: PaystackFinding[];
  /** Unresolved unapplied payments recorded UNAPPLIED_ALERT_MS or more before the read, oldest first. */
  olderUnapplied: string[];
  /** Webhook payments that never applied and whose transaction Paystack lists as REVERSED: refunded, not a mismatch. */
  refunded: { reference: string; paymentId: string }[];
}

/**
 * Compares one company's Paystack transactions with its payments (checklist 13, C14, D-124). Pure: reads nothing,
 * writes nothing. Only SUCCESS transactions count as paid: FAILED, REVERSED and PENDING (Paystack's `abandoned` is
 * FAILED) are never a finding in themselves.
 *
 * - PAID_NOT_RECORDED: a success with no payments row for its reference (any payment: a manual one an admin entered
 *   with the reference records it too). Not judged while paid in the last PAYSTACK_SETTLE_MS.
 * - AMOUNT_MISMATCH: the payments for the reference add up to another amount, or the transaction is not in KES.
 * - UNAPPLIED: each unresolved unapplied payment recorded less than UNAPPLIED_ALERT_MS before `window.to`; older ones
 *   are `olderUnapplied`. A resolved one is neither, and is not listed as `refunded` either, but it still counts as
 *   unapplied there: a reversed resolved payment (a refund is often why it was resolved) is never RECORDED_NOT_PAID.
 * - RECORDED_NOT_PAID: a webhook payment whose reference is not a success in the list, judged only well inside the
 *   window (`judged`, PAYSTACK_EDGE_MS and PAYSTACK_SETTLE_MS). A payment that never applied whose transaction is
 *   REVERSED is a refund instead (`refunded`). M17c (C8): a REVERSED transaction whose payments have refunds on record
 *   (`billing:refund`) totalling their full amount is matched; one refunded only in part, or not at all, is still
 *   RECORDED_NOT_PAID, for a person to look at. A partial refund leaves the transaction a SUCCESS at the amount paid
 *   (Paystack does not lower it), so it is matched by the amount rule above with no netting.
 *
 * `txs` are the company's own transactions (the caller keeps those whose reference is one of its attempts).
 */
export function comparePaystack(
  txs: readonly ProviderTransaction[],
  payments: readonly ReconcilePayment[],
  unapplied: readonly UnappliedPayment[],
  window: ReconcileWindow,
): PaystackComparison {
  const findings: PaystackFinding[] = [];
  const settled = window.to.getTime() - PAYSTACK_SETTLE_MS;
  const byRef = new Map<string, ReconcilePayment[]>();
  for (const p of payments) byRef.set(p.providerRef, [...(byRef.get(p.providerRef) ?? []), p]);

  const successes = new Map<string, ProviderTransaction>();
  const reversed = new Set<string>();
  for (const tx of txs) {
    if (tx.status === 'SUCCESS' && !successes.has(tx.reference)) successes.set(tx.reference, tx);
    if (tx.status === 'REVERSED') reversed.add(tx.reference);
  }
  for (const tx of successes.values()) {
    const recorded = byRef.get(tx.reference) ?? [];
    if (recorded.length === 0) {
      if (tx.paidAt === null || tx.paidAt.getTime() <= settled) findings.push({ kind: 'PAID_NOT_RECORDED', reference: tx.reference });
      continue;
    }
    const total = recorded.reduce((sum, p) => sum + p.amountKes, 0);
    if (tx.currency !== 'KES' || total !== tx.amountKes) findings.push({ kind: 'AMOUNT_MISMATCH', reference: tx.reference });
  }

  const alertFrom = window.to.getTime() - UNAPPLIED_ALERT_MS;
  const olderUnapplied: string[] = [];
  for (const u of unapplied) {
    if (u.resolved) continue;
    if (u.recordedAt.getTime() > alertFrom) findings.push({ kind: 'UNAPPLIED', paymentId: u.paymentId, invoiceId: u.invoiceId });
    else olderUnapplied.push(u.paymentId);
  }

  const unappliedIds = new Set(unapplied.map((u) => u.paymentId));
  const resolvedIds = new Set(unapplied.filter((u) => u.resolved).map((u) => u.paymentId));
  const refunded: PaystackComparison['refunded'] = [];
  const judgedRefs = new Set<string>();
  for (const p of payments) {
    if (!judged(p, window) || successes.has(p.providerRef) || judgedRefs.has(p.providerRef)) continue;
    judgedRefs.add(p.providerRef);
    if (reversed.has(p.providerRef) && unappliedIds.has(p.paymentId)) {
      if (!resolvedIds.has(p.paymentId)) refunded.push({ reference: p.providerRef, paymentId: p.paymentId });
    } else if (!(reversed.has(p.providerRef) && refundedInFull(byRef.get(p.providerRef) ?? []))) {
      findings.push({ kind: 'RECORDED_NOT_PAID', reference: p.providerRef });
    }
  }
  return { findings, olderUnapplied, refunded };
}

/** M17c (C8): the payments under one reference have refunds on record totalling everything they paid. */
function refundedInFull(recorded: readonly ReconcilePayment[]): boolean {
  const paid = recorded.reduce((sum, p) => sum + p.amountKes, 0);
  const back = recorded.reduce((sum, p) => sum + (p.refundedKes ?? 0), 0);
  return paid > 0 && back >= paid;
}

/** Whether a payment is one RECORDED_NOT_PAID may judge: a webhook one, paid and started well inside the window. */
function judged(p: ReconcilePayment, window: ReconcileWindow): boolean {
  const oldest = window.from.getTime() + PAYSTACK_EDGE_MS;
  return (
    p.webhook &&
    p.attemptCreatedAt !== null &&
    p.attemptCreatedAt.getTime() >= oldest &&
    p.paidAt.getTime() >= oldest &&
    p.paidAt.getTime() <= window.to.getTime() - PAYSTACK_SETTLE_MS
  );
}

/** The characters a reference may be logged with; anything else (another integration's free text) is not written. */
const LOGGABLE_REFERENCE = /^[A-Za-z0-9._=-]{1,100}$/;

/** A reference as a log line or Sentry message may carry it: itself when plain, else only its length. */
export function loggableReference(reference: string): string {
  return LOGGABLE_REFERENCE.test(reference) ? reference : `<invalid len=${reference.length}>`;
}

const findingLine = (company: string, f: PaystackFinding): string =>
  `paystack mismatch company=${company} kind=${f.kind}` +
  (f.reference !== undefined ? ` reference=${loggableReference(f.reference)}` : '') +
  (f.paymentId ? ` payment=${f.paymentId}` : '') +
  (f.invoiceId ? ` invoice=${f.invoiceId}` : '');

/**
 * What one company's findings (or, with `companyId` null, the run's UNKNOWN_REFERENCE findings) become: the shared caps
 * of `summarizeFindings` (finding-summary.ts), the one event naming references or payment ids.
 */
export function summarizePaystack(companyId: string | null, findings: readonly PaystackFinding[]): { lines: string[]; event: string | null } {
  const company = companyId ?? 'none';
  return summarizeFindings(findings, {
    line: (f) => findingLine(company, f),
    more: (notLogged, total) => `paystack mismatch company=${company}: ${notLogged} more not logged (${total} in all)`,
    countBy: (f) => f.kind,
    item: (f) => (f.reference !== undefined ? loggableReference(f.reference) : (f.paymentId ?? f.kind)),
    event: ({ findings: n, items, counts, first }) => `paystack mismatch company=${company} findings=${n} ids=${items} kinds=${counts} first=${first}`,
  });
}

/**
 * The informational lines of one company's comparison (never counted, never a Sentry event): one line for the
 * unapplied payments past UNAPPLIED_ALERT_MS (a count and the first EVENT_ITEM_CAP ids), and one per refunded payment
 * (at most LOG_LINE_CAP).
 */
export function paystackInfoLines(companyId: string, comparison: Pick<PaystackComparison, 'olderUnapplied' | 'refunded'>): string[] {
  const lines: string[] = [];
  const older = comparison.olderUnapplied;
  if (older.length > 0) {
    const first = older.slice(0, EVENT_ITEM_CAP).join(',') + (older.length > EVENT_ITEM_CAP ? ` (+${older.length - EVENT_ITEM_CAP} more)` : '');
    lines.push(`paystack info company=${companyId} unapplied older than 48 h (not counted; resolve in the platform console): count=${older.length} first=${first}`);
  }
  for (const r of comparison.refunded.slice(0, LOG_LINE_CAP)) {
    lines.push(`paystack info company=${companyId} refunded (unapplied payment reversed at Paystack; not counted) reference=${loggableReference(r.reference)} payment=${r.paymentId}`);
  }
  return lines;
}

/** The ONE Sentry event of a company's run (or of the run's unknown references) with Paystack findings. */
export class PaystackMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaystackMismatchError';
  }
}

/** What `prepare` hands every company of one call. */
interface PaystackCallState extends JobCallState {
  /** Null: no provider is configured (manual payments only); only UNAPPLIED is checked. */
  provider: PaymentProvider | null;
  txs: ProviderTransaction[];
  window: ReconcileWindow;
}

/** A uuid, so an odd audit `entityId` can never reach a uuid column's filter (it would fail the whole company). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `paystack-reconcile` (checklist 13, O2, C14, D-124): the daily Paystack-vs-payments check, called by the backup cron
 * on its 00 UTC run. Alerts only (a log line per finding and one Sentry event per company); never writes.
 *
 * - `prepare`, once per HTTP call: the provider's transactions of the last 48 h (`PaymentProvider.listTransactions`,
 *   every page). A provider that cannot be read throws 503 PAYMENT_PROVIDER_UNAVAILABLE out of the call, before any
 *   company runs, so the cron's reconcile heartbeat gets `/fail`: a partial list never reads as a clean run.
 * - `runGlobal`, once per run: every success in Raseed's own reference format (`parseProviderReference`) that is no
 *   company's attempt is UNKNOWN_REFERENCE, with no company (`PlatformDirectoryService.findAttemptOwners`, cross-tenant
 *   call 24). Successes in any other format (another integration on a shared Paystack account) are one informational
 *   line per run, never a finding (fix round 1 ruling).
 * - `runCompany`, inside the company's tenant transaction (RLS): its attempts among the listed paid or reversed
 *   references, its payments for those and its recent webhook payments, and every payment it has with a
 *   PAYMENT_UNAPPLIED audit row (all of them: a finding only while recorded less than 48 h ago, else informational;
 *   neither once resolved, which `PlatformDirectoryService.listUnappliedResolutions` reads, cross-tenant call 26, as
 *   the app role holds nothing on platform_audit_logs), compared by `comparePaystack`. The alerts and the informational lines go out from `afterCommit`.
 */
@Injectable()
export class PaystackReconcileJob implements JobRunner {
  readonly name = 'paystack-reconcile' as const;
  private readonly logger = new Logger('PaystackReconcile');

  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: PaymentProviderRegistry,
    private readonly directory: PlatformDirectoryService,
    private readonly clock: Clock,
  ) {}

  async prepare(): Promise<PaystackCallState> {
    const to = this.clock.now();
    const window = { from: new Date(to.getTime() - PAYSTACK_WINDOW_MS), to };
    const provider = this.providers.active();
    if (!provider) return { provider: null, txs: [], window };
    return { provider, txs: await provider.listTransactions(window.from, window.to), window };
  }

  async runGlobal(state: JobCallState, ctx: JobRunContext = {}): Promise<{ findings: number }> {
    const { provider, txs } = state as PaystackCallState;
    if (!provider) {
      this.logger.warn('paystack-reconcile: no payment provider is configured; only unapplied payments are checked');
      return { findings: 0 };
    }
    const paid = statusReferences(txs, 'SUCCESS');
    const ours = paid.filter((reference) => parseProviderReference(reference) !== null);
    const foreign = paid.length - ours.length;
    if (foreign > 0) this.logger.log(`paystack info company=none references outside Raseed's format (not counted): count=${foreign}`);
    const owners = await this.directory.findAttemptOwners(provider.id, ours);
    const findings: PaystackFinding[] = ours.filter((reference) => !owners.has(reference)).map((reference) => ({ kind: 'UNKNOWN_REFERENCE', reference }));
    this.alert(null, findings, ctx.requestId);
    return { findings: findings.length };
  }

  async runCompany(companyId: string, state: JobCallState): Promise<JobCompanyResult> {
    const { provider, txs, window } = state as PaystackCallState;
    const db = this.prisma.db;
    let own: ProviderTransaction[] = [];
    const payments: ReconcilePayment[] = [];
    if (provider) {
      // Paid, and reversed (a refund of a payment that never applied is told apart from RECORDED_NOT_PAID).
      const listed = [...statusReferences(txs, 'SUCCESS'), ...statusReferences(txs, 'REVERSED')];
      const owned =
        listed.length === 0
          ? new Set<string>()
          : new Set(
              (await db.paymentAttempt.findMany({ where: { provider: provider.id, providerRef: { in: listed } }, select: { providerRef: true } })).map(
                (a) => a.providerRef,
              ),
            );
      own = txs.filter((tx) => owned.has(tx.reference));
      const rows = await db.payment.findMany({
        where: {
          OR: [
            ...(owned.size > 0 ? [{ providerRef: { in: [...owned] } }] : []),
            // The webhook payments RECORDED_NOT_PAID may judge (`judged` re-checks the edges, with the attempt's date).
            {
              provider: provider.id,
              providerEventId: { not: null },
              paidAt: { gte: new Date(window.from.getTime() + PAYSTACK_EDGE_MS), lte: new Date(window.to.getTime() - PAYSTACK_SETTLE_MS) },
            },
          ],
        },
        select: { id: true, providerRef: true, amountKes: true, paidAt: true, provider: true, providerEventId: true },
        // Findings and log lines follow this order, so it is fixed (paid time, then reference) rather than left to the plan.
        orderBy: [{ paidAt: 'asc' }, { providerRef: 'asc' }],
      });
      const webhookRefs = [...new Set(rows.filter((p) => p.providerEventId !== null && p.providerRef !== null).map((p) => p.providerRef!))];
      const started = new Map(
        webhookRefs.length === 0
          ? []
          : (
              await db.paymentAttempt.findMany({
                where: { provider: provider.id, providerRef: { in: webhookRefs } },
                select: { providerRef: true, createdAt: true },
              })
            ).map((a) => [a.providerRef, a.createdAt]),
      );
      // M17c (C8): the refunds on record of these payments (RLS: the company's own).
      const refundRows = rows.length === 0 ? [] : await db.paymentRefund.groupBy({ by: ['paymentId'], where: { paymentId: { in: rows.map((p) => p.id) } }, _sum: { amountKes: true } });
      const refundedOf = new Map(refundRows.map((r) => [r.paymentId, r._sum.amountKes ?? 0]));
      for (const p of rows) {
        if (p.providerRef === null) continue;
        payments.push({
          refundedKes: refundedOf.get(p.id) ?? 0,
          paymentId: p.id,
          providerRef: p.providerRef,
          amountKes: p.amountKes,
          paidAt: p.paidAt,
          webhook: p.provider === provider.id && p.providerEventId !== null,
          attemptCreatedAt: started.get(p.providerRef) ?? null,
        });
      }
    }

    // Every payment the company has that did not apply (C14). The PAYMENT_UNAPPLIED row is written in the payment's own
    // transaction by BillingService.applyPayment, so its `at` is when the payment row was recorded (`payments` has no
    // createdAt); never removed (audit_logs is append-only).
    const marked = await db.auditLog.findMany({ where: { action: 'PAYMENT_UNAPPLIED', entity: 'Payment' }, select: { entityId: true, at: true } });
    const recordedAt = new Map<string, Date>();
    for (const a of marked) {
      if (a.entityId === null || !UUID.test(a.entityId)) continue;
      const seen = recordedAt.get(a.entityId);
      if (!seen || a.at < seen) recordedAt.set(a.entityId, a.at);
    }
    // Every marker of the company (few: one per payment an admin resolved), rather than a filter per payment id.
    const resolved = recordedAt.size === 0 ? new Map<string, unknown>() : await this.directory.listUnappliedResolutions(companyId);
    const unapplied: UnappliedPayment[] =
      recordedAt.size === 0
        ? []
        : (
            await db.payment.findMany({ where: { id: { in: [...recordedAt.keys()] } }, select: { id: true, invoiceId: true } })
          )
            .map((p) => ({ paymentId: p.id, invoiceId: p.invoiceId, recordedAt: recordedAt.get(p.id)!, resolved: resolved.has(p.id) }))
            .sort((x, y) => x.recordedAt.getTime() - y.recordedAt.getTime() || x.paymentId.localeCompare(y.paymentId));

    const comparison = comparePaystack(own, payments, unapplied, window);
    const { requestId } = currentTenant();
    return {
      findings: comparison.findings.length,
      afterCommit: () => {
        for (const line of paystackInfoLines(companyId, comparison)) this.logger.log(line);
        this.alert(companyId, comparison.findings, requestId);
      },
    };
  }

  /** The log lines and the one Sentry event of a company's findings (or the run's unknown references). */
  private alert(companyId: string | null, findings: readonly PaystackFinding[], requestId?: string): void {
    const { lines, event } = summarizePaystack(companyId, findings);
    for (const line of lines) this.logger.warn(line);
    if (event) {
      getErrorReporter().report(new PaystackMismatchError(event), { ...(companyId ? { companyId } : {}), ...(requestId ? { requestId } : {}) });
    }
  }
}

/** The distinct references the list shows with this status. */
function statusReferences(txs: readonly ProviderTransaction[], status: ProviderTransaction['status']): string[] {
  return [...new Set(txs.filter((tx) => tx.status === status).map((tx) => tx.reference))];
}
