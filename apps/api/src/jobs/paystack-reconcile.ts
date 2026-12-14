import { Injectable, Logger } from '@nestjs/common';
import { PaymentProviderRegistry } from '../billing/providers/provider.registry';
import type { PaymentProvider, ProviderTransaction } from '../billing/providers/payment-provider';
import { Clock } from '../common/clock';
import { getErrorReporter } from '../common/errors/error-reporter';
import { PlatformDirectoryService } from '../platform/platform-directory.service';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { summarizeFindings } from './finding-summary';
import type { JobCallState, JobCompanyResult, JobRunner } from './job-runner';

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
  providerRef: string;
  amountKes: number;
  paidAt: Date;
  /** Recorded from the active provider's signed webhook (`provider` is its id, `providerEventId` set). */
  webhook: boolean;
  /** When the company's attempt with this reference was created; null when there is none. */
  attemptCreatedAt: Date | null;
}

/** The provider list's window: `[from, to]`, `to` being when it was read. */
export interface ReconcileWindow {
  from: Date;
  to: Date;
}

/**
 * Compares one company's Paystack transactions with its payments (checklist 13, C14, D-124). Pure: reads nothing,
 * writes nothing. Only SUCCESS transactions count: FAILED and PENDING (Paystack's `abandoned` is FAILED) are never a
 * finding in themselves.
 *
 * - PAID_NOT_RECORDED: a success with no payments row for its reference (any payment: a manual one an admin entered
 *   with the reference records it too). Not judged while paid in the last PAYSTACK_SETTLE_MS.
 * - AMOUNT_MISMATCH: the payments for the reference add up to another amount, or the transaction is not in KES.
 * - UNAPPLIED: every payment given in `unapplied`, one finding each.
 * - RECORDED_NOT_PAID: a webhook payment whose reference is not a success in the list, judged only well inside the
 *   window (`judged`, PAYSTACK_EDGE_MS and PAYSTACK_SETTLE_MS).
 *
 * `txs` are the company's own transactions (the caller keeps those whose reference is one of its attempts).
 */
export function comparePaystack(
  txs: readonly ProviderTransaction[],
  payments: readonly ReconcilePayment[],
  unapplied: readonly { paymentId: string; invoiceId: string }[],
  window: ReconcileWindow,
): PaystackFinding[] {
  const found: PaystackFinding[] = [];
  const settled = window.to.getTime() - PAYSTACK_SETTLE_MS;
  const byRef = new Map<string, ReconcilePayment[]>();
  for (const p of payments) byRef.set(p.providerRef, [...(byRef.get(p.providerRef) ?? []), p]);

  const successes = new Map<string, ProviderTransaction>();
  for (const tx of txs) if (tx.status === 'SUCCESS' && !successes.has(tx.reference)) successes.set(tx.reference, tx);
  for (const tx of successes.values()) {
    const recorded = byRef.get(tx.reference) ?? [];
    if (recorded.length === 0) {
      if (tx.paidAt === null || tx.paidAt.getTime() <= settled) found.push({ kind: 'PAID_NOT_RECORDED', reference: tx.reference });
      continue;
    }
    const total = recorded.reduce((sum, p) => sum + p.amountKes, 0);
    if (tx.currency !== 'KES' || total !== tx.amountKes) found.push({ kind: 'AMOUNT_MISMATCH', reference: tx.reference });
  }

  for (const u of unapplied) found.push({ kind: 'UNAPPLIED', paymentId: u.paymentId, invoiceId: u.invoiceId });

  const judgedRefs = new Set<string>();
  for (const p of payments) {
    if (!judged(p, window) || successes.has(p.providerRef) || judgedRefs.has(p.providerRef)) continue;
    judgedRefs.add(p.providerRef);
    found.push({ kind: 'RECORDED_NOT_PAID', reference: p.providerRef });
  }
  return found;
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

const findingLine = (company: string, f: PaystackFinding): string =>
  `paystack mismatch company=${company} kind=${f.kind}` +
  (f.reference ? ` reference=${f.reference}` : '') +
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
    item: (f) => f.reference ?? f.paymentId ?? f.kind,
    event: ({ findings: n, items, counts, first }) => `paystack mismatch company=${company} findings=${n} ids=${items} kinds=${counts} first=${first}`,
  });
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
 * - `runGlobal`, once per run: every success whose reference is no company's attempt is UNKNOWN_REFERENCE, with no
 *   company (`PlatformDirectoryService.findAttemptOwners`, cross-tenant call 24).
 * - `runCompany`, inside the company's tenant transaction (RLS): its attempts among the listed references, its
 *   payments for those and its recent webhook payments, and every payment it has with a PAYMENT_UNAPPLIED audit row
 *   (all time, C14), compared by `comparePaystack`. The alerts go out from `afterCommit`.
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

  async runGlobal(state: JobCallState): Promise<{ findings: number }> {
    const { provider, txs } = state as PaystackCallState;
    if (!provider) {
      this.logger.warn('paystack-reconcile: no payment provider is configured; only unapplied payments are checked');
      return { findings: 0 };
    }
    const references = successReferences(txs);
    const owners = await this.directory.findAttemptOwners(provider.id, references);
    const findings: PaystackFinding[] = references.filter((reference) => !owners.has(reference)).map((reference) => ({ kind: 'UNKNOWN_REFERENCE', reference }));
    this.alert(null, findings);
    return { findings: findings.length };
  }

  async runCompany(companyId: string, state: JobCallState): Promise<JobCompanyResult> {
    const { provider, txs, window } = state as PaystackCallState;
    const db = this.prisma.db;
    let own: ProviderTransaction[] = [];
    const payments: ReconcilePayment[] = [];
    if (provider) {
      const listed = successReferences(txs);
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
        select: { providerRef: true, amountKes: true, paidAt: true, provider: true, providerEventId: true },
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
      for (const p of rows) {
        if (p.providerRef === null) continue;
        payments.push({
          providerRef: p.providerRef,
          amountKes: p.amountKes,
          paidAt: p.paidAt,
          webhook: p.provider === provider.id && p.providerEventId !== null,
          attemptCreatedAt: started.get(p.providerRef) ?? null,
        });
      }
    }

    // Every payment the company has that did not apply (C14: all time, so none is missed). Written in the payment's
    // own transaction by BillingService.applyPayment, and never removed (audit_logs is append-only).
    const marked = await db.auditLog.findMany({ where: { action: 'PAYMENT_UNAPPLIED', entity: 'Payment' }, select: { entityId: true } });
    const ids = [...new Set(marked.map((a) => a.entityId).filter((id): id is string => id !== null && UUID.test(id)))];
    const unapplied =
      ids.length === 0
        ? []
        : (await db.payment.findMany({ where: { id: { in: ids } }, select: { id: true, invoiceId: true }, orderBy: [{ paidAt: 'asc' }, { id: 'asc' }] })).map(
            (p) => ({ paymentId: p.id, invoiceId: p.invoiceId }),
          );

    const findings = comparePaystack(own, payments, unapplied, window);
    const { requestId } = currentTenant();
    return { findings: findings.length, afterCommit: () => this.alert(companyId, findings, requestId) };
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

/** The distinct references the list shows as paid. */
function successReferences(txs: readonly ProviderTransaction[]): string[] {
  return [...new Set(txs.filter((tx) => tx.status === 'SUCCESS').map((tx) => tx.reference))];
}
