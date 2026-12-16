import type { Prisma } from '@prisma/client';
import {
  addCalendarMonths,
  formatInvoiceNumber,
  REFUND_REASONS,
  refundForPeriod,
  resolveSubscription,
  unusedWholeMonths,
  type RefundReason,
} from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../src/audit/audit.service';
import { safeTrace } from '../src/common/errors/safe-error';
import { PrismaService } from '../src/prisma/prisma.service';
import type { AuditActionCode } from '../src/reports/report-labels';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { logToStderr } from './privacy-user-export';

/**
 * M17b (owner answer O1; rulings R2, R3, R4): records a refund of a company's unused whole months and ends its paid time.
 * The money itself is refunded BY HAND in the Paystack dashboard (R2): nothing here calls a payment provider. Runbook:
 * docs/runbooks/refunds.md. Run with production database access:
 *
 *   pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason TERMS_OBJECTION|FORGOT_TO_CANCEL            dry run
 *   pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason TERMS_OBJECTION|FORGOT_TO_CANCEL --execute
 *   (in the image: node dist/scripts/billing-refund-unused.js ...)
 *
 * The periods considered are the company's paid periods not yet ended now: the one in progress and any prepaid later
 * ones, each from the SUBSCRIPTION_RENEWED audit row its payment wrote (`after.periodStartsAt`, `periodEndsAt`,
 * `invoiceId`), as the invoice PDF reads them. A period an earlier refund cut short is capped at that refund's cutoff
 * (and a period starting at or after it is gone): renewal rows are never rewritten, so the cap comes from the
 * SUBSCRIPTION_REFUND_RECORDED rows written after them. The periods left must run end to end from one in progress now
 * to the subscription's `periodEndsAt`; otherwise the record does not match and the case is handled by hand.
 *
 * Per period (R3): months count from its start in calendar months, a month is used once it has started, and the refund
 * is `floor(invoice.amountKes x unusedMonths / monthsInPeriod)` of the PAID SUBSCRIPTION invoice its row names. A prepaid
 * period not yet started refunds in full. The cutoff is the end of the last started month of the period in progress.
 *
 * Refused, with nothing written: the company or its subscription is unknown; it is not ACTIVE (no paid period in
 * progress: a trial, grace, read-only or cancelled company); `TERMS_OBJECTION` on a MONTHLY plan (O1: the plan just ends
 * at the end of the paid month); the record does not match (above); an invoice is not a PAID SUBSCRIPTION invoice; or
 * nothing is unused (a second run, or a monthly plan with no prepaid period).
 *
 * `--execute`, in ONE transaction under the company lock (FOR NO KEY UPDATE, as BillingService takes it): the
 * subscription's `periodEndsAt` and `cancelsAt` become the cutoff and `interval` that of the period in progress (a scheduled cancel the manager can still undo, but
 * the refunded time cannot come back), `cancelledAt` is kept or set to now, `periodStartsAt` becomes the start of the
 * period in progress and `earlierPeriodStarts` empty (the unstarted starts are dropped); every OPEN invoice is voided
 * (`INVOICE_VOIDED`, reason REFUNDED), as a cancel voids them; and `SUBSCRIPTION_REFUND_RECORDED` is audited with a null
 * actor (no company user acted), the reason, the cutoff, the months and KES per period and in total.
 */

export interface RefundDeps {
  prisma: PrismaService;
  audit: AuditService;
}

export interface RefundArgs {
  company: string;
  reason: RefundReason;
  execute: boolean;
}

export interface RefundPeriodLine {
  invoiceId: string;
  invoiceNumber: number;
  periodStartsAt: Date;
  /** The period's end as paid (before any refund cut it short). */
  periodEndsAt: Date;
  monthsInPeriod: number;
  unusedMonths: number;
  amountKes: number;
  refundKes: number;
}

export interface RefundResult {
  companyId: string;
  subscriptionId: string;
  reason: RefundReason;
  /** The end of the last started month of the period in progress: the new `periodEndsAt` and `cancelsAt`. */
  cutoff: Date;
  /** The periods with unused months, in order. */
  periods: RefundPeriodLine[];
  unusedMonths: number;
  refundKes: number;
  executed: boolean;
  voidedInvoices: number;
}

const REFUND_ACTION: AuditActionCode = 'SUBSCRIPTION_REFUND_RECORDED';
const RENEWED_ACTION: AuditActionCode = 'SUBSCRIPTION_RENEWED';
const VOIDED_ACTION: AuditActionCode = 'INVOICE_VOIDED';
const BY_HAND = 'the paid periods on record do not match the subscription; handle this refund by hand (docs/runbooks/refunds.md)';

function obj(v: Prisma.JsonValue | null): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function date(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function refundUnused(args: RefundArgs, deps: RefundDeps, now: Date): Promise<RefundResult> {
  const companyId = z.string().uuid().safeParse(args.company);
  if (!companyId.success) throw new Error('invalid input: company must be a uuid');
  if (!REFUND_REASONS.includes(args.reason)) throw new Error(`invalid input: reason must be one of ${REFUND_REASONS.join(', ')}`);
  const company = companyId.data;

  return deps.prisma.runInTenant(systemTenantContext(company), async (db) => {
    const locked = await db.$queryRaw<{ id: string }[]>`SELECT id FROM companies WHERE id = ${company}::uuid FOR NO KEY UPDATE`;
    if (locked.length !== 1) throw new Error(`refusing: no company ${company}`);
    const sub = await db.subscription.findFirst({ where: { companyId: company } });
    if (!sub) throw new Error(`refusing: company ${company} has no subscription`);
    const status = resolveSubscription(sub, now).status;
    if (status !== 'ACTIVE' || !sub.periodEndsAt) throw new Error(`refusing: no paid period in progress (the subscription is ${status}); nothing to refund`);
    if (args.reason === 'TERMS_OBJECTION' && sub.interval === 'MONTHLY') {
      throw new Error('refusing: TERMS_OBJECTION on a MONTHLY plan is not refunded (O1); the plan ends at the end of the paid month when the customer cancels');
    }

    // Earlier refunds cap the periods paid before them (their renewal rows still name the full period).
    const refunds = await db.auditLog.findMany({
      where: { companyId: company, action: REFUND_ACTION, entity: 'Subscription', entityId: sub.id },
      orderBy: { at: 'asc' },
      select: { at: true, after: true },
    });
    const renewals = await db.auditLog.findMany({
      where: { companyId: company, action: RENEWED_ACTION, entity: 'Subscription', entityId: sub.id },
      orderBy: { at: 'asc' },
      select: { at: true, after: true },
    });
    type Period = { start: Date; paidEnd: Date; end: Date; invoiceId: string; interval: 'MONTHLY' | 'ANNUAL' | null };
    const periods: Period[] = [];
    for (const row of renewals) {
      const after = obj(row.after);
      const start = date(after.periodStartsAt);
      const paidEnd = date(after.periodEndsAt);
      const invoiceId = typeof after.invoiceId === 'string' ? after.invoiceId : null;
      const interval = after.interval === 'MONTHLY' || after.interval === 'ANNUAL' ? after.interval : null;
      if (!start || !paidEnd || !invoiceId) continue;
      let end: Date | null = paidEnd;
      for (const refund of refunds) {
        if (refund.at.getTime() < row.at.getTime()) continue;
        const cut = date(obj(refund.after).cutoff);
        if (!cut) continue;
        if (start.getTime() >= cut.getTime()) end = null;
        else if (end && cut.getTime() < end.getTime()) end = cut;
        if (!end) break;
      }
      if (end && end.getTime() > now.getTime()) periods.push({ start, paidEnd, end, invoiceId, interval });
    }
    periods.sort((a, b) => a.start.getTime() - b.start.getTime());

    // The periods must run end to end, from one in progress now to the subscription's end.
    const first = periods[0];
    if (!first || first.start.getTime() > now.getTime()) throw new Error(`refusing: no payment record for a period in progress; ${BY_HAND}`);
    for (let i = 1; i < periods.length; i++) {
      if (periods[i]!.start.getTime() !== periods[i - 1]!.end.getTime()) throw new Error(`refusing: ${BY_HAND}`);
    }
    if (periods[periods.length - 1]!.end.getTime() !== sub.periodEndsAt.getTime()) throw new Error(`refusing: ${BY_HAND}`);

    const lines: RefundPeriodLine[] = [];
    let cutoff: Date | null = null;
    for (const p of periods) {
      const invoice = await db.invoice.findFirst({ where: { id: p.invoiceId, companyId: company }, select: { number: true, kind: true, status: true, amountKes: true } });
      if (!invoice || invoice.kind !== 'SUBSCRIPTION' || invoice.status !== 'PAID') {
        throw new Error(`refusing: invoice ${p.invoiceId} is not a PAID SUBSCRIPTION invoice of this company; ${BY_HAND}`);
      }
      const months = unusedWholeMonths(p.start, p.end, now);
      const monthsInPeriod = unusedWholeMonths(p.start, p.paidEnd, now).total;
      if (p === first) {
        const end = addCalendarMonths(p.start, months.used);
        cutoff = end.getTime() < p.end.getTime() ? end : p.end;
      }
      if (months.unused === 0) continue;
      lines.push({
        invoiceId: p.invoiceId,
        invoiceNumber: invoice.number,
        periodStartsAt: p.start,
        periodEndsAt: p.paidEnd,
        monthsInPeriod,
        unusedMonths: months.unused,
        amountKes: invoice.amountKes,
        refundKes: refundForPeriod(invoice.amountKes, months.unused, monthsInPeriod),
      });
    }
    const unusedMonths = lines.reduce((n, l) => n + l.unusedMonths, 0);
    const refundKes = lines.reduce((n, l) => n + l.refundKes, 0);
    if (unusedMonths === 0 || !cutoff) throw new Error('refusing: nothing unused to refund (every paid month has started)');

    const result: RefundResult = { companyId: company, subscriptionId: sub.id, reason: args.reason, cutoff, periods: lines, unusedMonths, refundKes, executed: false, voidedInvoices: 0 };
    if (!args.execute) return result;
    // The interval of the period that is left: a dropped prepaid period may have changed it, and the interval prices
    // upgrades and extra seats for the rest of the period in progress.
    const interval = first.interval ?? sub.interval;

    const { count } = await db.subscription.updateMany({
      where: { id: sub.id, periodEndsAt: sub.periodEndsAt },
      data: { periodEndsAt: cutoff, cancelsAt: cutoff, cancelledAt: sub.cancelledAt ?? now, periodStartsAt: first.start, earlierPeriodStarts: [], interval },
    });
    if (count !== 1) throw new Error('refusing: the subscription changed while this ran; run it again');

    // As a cancel does: an open quote priced on the old period must not be paid after the refund.
    const open = await db.invoice.findMany({ where: { companyId: company, status: 'OPEN' }, select: { id: true, number: true, kind: true } });
    let voided = 0;
    for (const inv of open) {
      const done = await db.invoice.updateMany({ where: { id: inv.id, status: 'OPEN' }, data: { status: 'VOID', voidedAt: now } });
      if (done.count !== 1) continue;
      voided++;
      await deps.audit.record({
        action: VOIDED_ACTION,
        entity: 'Invoice',
        entityId: inv.id,
        actorId: null,
        before: { status: 'OPEN' },
        after: { status: 'VOID', number: inv.number, kind: inv.kind, reason: 'REFUNDED' },
      });
    }

    await deps.audit.record({
      action: REFUND_ACTION,
      entity: 'Subscription',
      entityId: sub.id,
      actorId: null,
      before: {
        interval: sub.interval,
        periodStartsAt: sub.periodStartsAt?.toISOString() ?? null,
        earlierPeriodStarts: sub.earlierPeriodStarts.map((d) => d.toISOString()),
        periodEndsAt: sub.periodEndsAt.toISOString(),
        cancelsAt: sub.cancelsAt?.toISOString() ?? null,
      },
      after: {
        reason: args.reason,
        via: 'cli',
        cutoff: cutoff.toISOString(),
        interval,
        periodStartsAt: first.start.toISOString(),
        earlierPeriodStarts: [],
        periodEndsAt: cutoff.toISOString(),
        cancelsAt: cutoff.toISOString(),
        unusedMonths,
        refundKes,
        periods: lines.map((l) => ({
          invoiceId: l.invoiceId,
          periodStartsAt: l.periodStartsAt.toISOString(),
          periodEndsAt: l.periodEndsAt.toISOString(),
          monthsInPeriod: l.monthsInPeriod,
          unusedMonths: l.unusedMonths,
          refundKes: l.refundKes,
        })),
      },
    });
    return { ...result, executed: true, voidedInvoices: voided };
  });
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** The plan as the operator reads it: one line per period with unused months, then the total and the cutoff. */
export function formatRefund(r: RefundResult): string {
  return [
    `Company ${r.companyId}, reason ${r.reason}:`,
    ...r.periods.map(
      (l) =>
        `  ${formatInvoiceNumber(l.invoiceNumber)} (KES ${l.amountKes}), ${day(l.periodStartsAt)} to ${day(l.periodEndsAt)}: ${l.unusedMonths} of ${l.monthsInPeriod} months unused, refund KES ${l.refundKes}`,
    ),
    `Total: ${r.unusedMonths} months, KES ${r.refundKes}. Access ends ${r.cutoff.toISOString()} (the end of the last started month).`,
  ].join('\n');
}

/** `--company x --reason y [--execute]` (or the `--flag=value` form). */
export function parseArgs(argv: string[]): { company?: string; reason?: string; execute: boolean } {
  const out: { company?: string; reason?: string; execute: boolean } = { execute: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--execute') {
      out.execute = true;
      continue;
    }
    const m = /^--(company|reason)(?:=(.*))?$/.exec(argv[i]!);
    if (m) out[m[1] as 'company' | 'reason'] = m[2] ?? argv[++i];
  }
  return out;
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.company || !parsed.reason) {
    throw new Error(`usage: billing:refund-unused --company <uuid> --reason ${REFUND_REASONS.join('|')} [--execute]`);
  }
  logToStderr();
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard; its log line goes to stderr
    const done = await refundUnused({ company: parsed.company, reason: parsed.reason as RefundReason, execute: parsed.execute }, { prisma, audit: new AuditService(prisma) }, new Date());
    if (!done.executed) {
      console.log(`${formatRefund(done)}\nDRY RUN: nothing was changed. Refund KES ${done.refundKes} in the Paystack dashboard first, then add --execute.`);
    } else {
      console.log(
        `${formatRefund(done)}\nRecorded: audit SUBSCRIPTION_REFUND_RECORDED; the paid time now ends ${done.cutoff.toISOString()}; ${done.voidedInvoices} open invoice(s) voided. ` +
          'Nothing was paid out by this tool: the refund is made in the Paystack dashboard. Tell the customer (docs/runbooks/refunds.md).',
      );
    }
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // As privacy-anonymise-user.ts: refusals and usage are plain Errors for the operator; anything else through safeTrace.
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
