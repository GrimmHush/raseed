import { Injectable, Logger } from '@nestjs/common';
import { PaddleSubscriptionService } from '../billing/paddle-subscription.service';
import { PADDLE } from '../billing/providers/paddle-events';
import { PaddleClient, type PaddlePaidTransaction, type PaddleSubscriptionState } from '../billing/providers/paddle.client';
import { SubscriptionService } from '../billing/subscription.service';
import { Clock } from '../common/clock';
import { getErrorReporter } from '../common/errors/error-reporter';
import { PlatformDirectoryService } from '../platform/platform-directory.service';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { summarizeFindings } from './finding-summary';
import type { JobCallState, JobCompanyResult, JobRunContext, JobRunner } from './job-runner';

/** As paystack-reconcile: each daily run overlaps the one before, and what is minutes old may still be on its way. */
export const PADDLE_WINDOW_MS = 48 * 3_600_000;
export const PADDLE_SETTLE_MS = 10 * 60_000;

export type PaddleFindingKind =
  | 'PAID_NOT_RECORDED'
  | 'UNAPPLIED'
  | 'UNKNOWN_COMPANY'
  | 'TWO_SUBSCRIPTIONS'
  | 'CHARGES_CANCELLED_COMPANY'
  | 'STATUS_DIFFERS'
  | 'CANCEL_DIFFERS'
  | 'ITEMS_DIFFER';

/** One mismatch: Paddle's ids only, never an amount or a name. */
export interface PaddleFinding {
  kind: PaddleFindingKind;
  id: string;
}

export interface OurPaddleSubscription {
  subscriptionId: string;
  status: string;
  /** Changed in the last PADDLE_SETTLE_MS: its event may still be on its way, so it is not judged. */
  settling: boolean;
}

/** Compares one company's stored card subscriptions with Paddle's. Pure. `itemsMatch` is not asked while a change is open. */
export function comparePaddleSubscriptions(
  company: { status: string | null; cancelScheduled: boolean },
  ours: readonly OurPaddleSubscription[],
  theirs: ReadonlyMap<string, PaddleSubscriptionState>,
  itemsMatch: (subscription: PaddleSubscriptionState) => boolean,
): PaddleFinding[] {
  const findings: PaddleFinding[] = [];
  const live = ours.filter((s) => theirs.has(s.subscriptionId));
  if (live.length > 1) findings.push({ kind: 'TWO_SUBSCRIPTIONS', id: live.map((s) => s.subscriptionId).join('+') });
  for (const our of ours) {
    if (our.settling) continue;
    const their = theirs.get(our.subscriptionId);
    const id = our.subscriptionId;
    if (our.status !== (their?.status ?? 'canceled')) findings.push({ kind: 'STATUS_DIFFERS', id });
    if (!their) continue;
    if (company.status === 'CANCELLED') findings.push({ kind: 'CHARGES_CANCELLED_COMPANY', id });
    if (company.status !== 'ACTIVE' || their.status !== 'active') continue;
    if (their.cancelScheduled !== company.cancelScheduled) findings.push({ kind: 'CANCEL_DIFFERS', id });
    if (!their.cancelScheduled && !itemsMatch(their)) findings.push({ kind: 'ITEMS_DIFFER', id });
  }
  return findings;
}

interface PaddleCallState extends JobCallState {
  /** Null: Paddle is not the provider, and the job does nothing. */
  paid: PaddlePaidTransaction[] | null;
  live: PaddleSubscriptionState[];
}

/** The one error-tracking event of a company's run with findings. */
export class PaddleMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaddleMismatchError';
  }
}

/**
 * `paddle-reconcile` (M31, D-203): the daily check of Paddle against our own records, on the backup cron's 00 UTC run.
 * It reports, and repairs only what is safe to repeat: a change that was paid for and never applied here is finished, and
 * a next payment that should have become lower is lowered. A Paddle that cannot be read fails the call (503), so a
 * partial list never reads as a clean run.
 */
@Injectable()
export class PaddleReconcileJob implements JobRunner {
  readonly name = 'paddle-reconcile' as const;
  private readonly logger = new Logger('PaddleReconcile');

  constructor(
    private readonly prisma: PrismaService,
    private readonly paddle: PaddleClient,
    private readonly card: PaddleSubscriptionService,
    private readonly subscriptions: SubscriptionService,
    private readonly directory: PlatformDirectoryService,
    private readonly clock: Clock,
  ) {}

  async prepare(): Promise<PaddleCallState> {
    if (!this.paddle.enabled()) return { paid: null, live: [] };
    const now = this.clock.now().getTime();
    const paid = await this.paddle.completedSince(new Date(now - PADDLE_WINDOW_MS));
    return { paid: paid.filter((t) => t.updatedAt.getTime() <= now - PADDLE_SETTLE_MS), live: await this.paddle.liveSubscriptions() };
  }

  /** What Paddle has that no company of ours knows: a payment, or a subscription still charging a card. */
  async runGlobal(state: JobCallState, ctx: JobRunContext = {}): Promise<{ findings: number }> {
    const { paid, live } = state as PaddleCallState;
    const keys = [
      ...(paid ?? []).map((t) => ({ id: t.id, transactionId: t.id, subscriptionId: t.subscriptionId, reference: t.reference })),
      ...live.map((s) => ({ id: s.id, transactionId: null, subscriptionId: s.id, reference: null })),
    ];
    const findings: PaddleFinding[] = [];
    for (const { id, ...key } of keys) {
      if (!(await this.directory.findProviderCompany(PADDLE, key))) findings.push({ kind: 'UNKNOWN_COMPANY', id });
    }
    this.alert(null, findings, ctx.requestId);
    return { findings: findings.length };
  }

  async runCompany(companyId: string, state: JobCallState): Promise<JobCompanyResult> {
    const { paid, live } = state as PaddleCallState;
    if (!paid) return { findings: 0 };
    const db = this.prisma.db;
    const now = this.clock.now();
    const rows = await db.providerSubscription.findMany({
      where: { provider: PADDLE },
      orderBy: { createdAt: 'asc' },
      select: { subscriptionId: true, status: true, lastEventAt: true, pendingAt: true },
    });
    const payments = await this.paymentFindings(paid, new Set(rows.map((r) => r.subscriptionId)), now);
    const sub = await this.subscriptions.current();
    const held = sub ? await this.card.held(db, sub) : null;
    const open = rows.some((r) => r.pendingAt !== null);
    const findings = [
      ...payments,
      ...comparePaddleSubscriptions(
        { status: sub?.status ?? null, cancelScheduled: Boolean(sub?.cancelsAt) },
        rows.map((r) => ({ subscriptionId: r.subscriptionId, status: r.status, settling: now.getTime() - r.lastEventAt.getTime() < PADDLE_SETTLE_MS })),
        new Map(live.map((s) => [s.id, s])),
        (their) => open || !held || this.card.matches(their.items, held),
      ),
    ];
    const { requestId } = currentTenant();
    return {
      findings: findings.length,
      afterCommit: async () => {
        this.alert(companyId, findings, requestId);
        if (open) await this.card.settle(companyId, requestId);
        else if (findings.some((f) => f.kind === 'ITEMS_DIFFER')) await this.card.lower(companyId, requestId);
      },
    };
  }

  private async paymentFindings(paid: readonly PaddlePaidTransaction[], subscriptionIds: ReadonlySet<string>, now: Date): Promise<PaddleFinding[]> {
    const db = this.prisma.db;
    const references = paid.flatMap((t) => (t.reference ? [t.reference] : []));
    const known = await db.providerTransactionRecord.findMany({
      where: { provider: PADDLE, OR: [{ transactionId: { in: paid.map((t) => t.id) } }, { reference: { in: references } }] },
      select: { transactionId: true, reference: true, status: true },
    });
    const recorded = new Set(known.filter((k) => k.status === 'COMPLETED').map((k) => k.transactionId));
    const ours = new Set(known.flatMap((k) => [k.transactionId, k.reference]));
    const missing = paid.filter(
      (t) => !recorded.has(t.id) && (ours.has(t.id) || (t.reference !== null && ours.has(t.reference)) || (t.subscriptionId !== null && subscriptionIds.has(t.subscriptionId))),
    );
    const unapplied = await db.auditLog.findMany({
      where: { action: 'PAYMENT_UNAPPLIED', entity: 'ProviderTransaction', at: { gt: new Date(now.getTime() - PADDLE_WINDOW_MS) } },
      select: { entityId: true },
    });
    return [
      ...missing.map((t) => ({ kind: 'PAID_NOT_RECORDED' as const, id: t.id })),
      ...unapplied.map((a) => ({ kind: 'UNAPPLIED' as const, id: a.entityId ?? 'unknown' })),
    ];
  }

  private alert(companyId: string | null, findings: readonly PaddleFinding[], requestId?: string): void {
    const company = companyId ?? 'none';
    const { lines, event } = summarizeFindings(findings, {
      line: (f) => `paddle mismatch company=${company} kind=${f.kind} id=${f.id}`,
      more: (notLogged, total) => `paddle mismatch company=${company}: ${notLogged} more not logged (${total} in all)`,
      countBy: (f) => f.kind,
      item: (f) => f.id,
      event: ({ findings: n, items, counts, first }) => `paddle mismatch company=${company} findings=${n} ids=${items} kinds=${counts} first=${first}`,
    });
    for (const line of lines) this.logger.warn(line);
    if (event) getErrorReporter().report(new PaddleMismatchError(event), { ...(companyId ? { companyId } : {}), ...(requestId ? { requestId } : {}) });
  }
}
