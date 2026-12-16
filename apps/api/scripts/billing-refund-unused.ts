import type { Prisma } from '@prisma/client';
import {
  addCalendarMonths,
  formatInvoiceNumber,
  REFUND_REASONS,
  refundForPeriod,
  resolveSubscription,
  termsEffectiveAt,
  unusedWholeMonths,
  type LegalVersions,
  type RefundReason,
} from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../src/audit/audit.service';
import { LegalVersionsProvider } from '../src/auth/legal-versions';
import { safeTrace } from '../src/common/errors/safe-error';
import { coveredBeforeNotice } from '../src/legal/covered-before-notice';
import { PrismaService } from '../src/prisma/prisma.service';
import type { AuditActionCode } from '../src/reports/report-labels';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { logToStderr } from './privacy-user-export';

/**
 * M17b (owner answer O1; rulings R2, R3, R4): records a refund of a company's unused whole months and ends its paid time.
 * The money itself is refunded BY HAND in the Paystack dashboard (R2): nothing here calls a payment provider. Runbook:
 * docs/runbooks/refunds.md. Run with production database access:
 *
 *   pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason <reason>                                   dry run
 *   pnpm --filter @raseed/api billing:refund-unused --company <uuid> --reason <reason> --execute --expect-kes <n> [--paystack-ref <ref>]
 *   (in the image: node dist/scripts/billing-refund-unused.js ...)
 *   <reason>: TERMS_OBJECTION | FORGOT_TO_CANCEL | WRONG_PLAN | NOT_AS_PROMISED (WRONG_PLAN and NOT_AS_PROMISED: the
 *   amount a suggestion the owner decides on; fix round 1, M5)
 *
 * The dry run prints the company's name, each period's payment (method, provider, reference: where to refund it), the
 * add-on payments (UPGRADE, EXTRA_SEAT, EXTRA_PROJECT) paid since the period in progress began, which are NOT included
 * (R3), and the published terms' effective date for this company (information only: under O1 an annual objector is
 * refunded even while O3 keeps its current period on the old terms; fix round 1, I2).
 * `--execute` needs `--expect-kes`, the KES refunded in Paystack; it refuses unless that equals the total computed now
 * (fix round 1, I1: a month that started between the dry run and the execute would otherwise record less than was paid
 * out). `--paystack-ref` is stored in the audit row.
 *
 * The periods considered are the company's paid periods not yet ended now: the one in progress and any prepaid later
 * ones, each from the SUBSCRIPTION_RENEWED audit row its payment wrote (`after.periodStartsAt`, `periodEndsAt`,
 * `invoiceId`), as the invoice PDF reads them. A period an earlier refund cut short is capped at that refund's cutoff
 * (and a period starting at or after it is gone): renewal rows are never rewritten, so the cap comes from the
 * SUBSCRIPTION_REFUND_RECORDED rows written after them. The periods left must run end to end from one in progress now
 * to the subscription's `periodEndsAt`; otherwise the record does not match and the case is handled by hand.
 *
 * Which periods are refunded (final review, I1):
 * - PREPAID_ONLY: for FORGOT_TO_CANCEL and WRONG_PLAN, when a paid period that has not started exists (a prepaid
 *   renewal), only those periods are refunded, in full. The dispute is about the renewal: the period in progress keeps
 *   its paid time, and the cutoff is its end.
 * - UNUSED_MONTHS: otherwise (and always for TERMS_OBJECTION and NOT_AS_PROMISED), every period not yet ended: the
 *   unused whole months of the period in progress and any prepaid periods in full. The cutoff is the end of the last
 *   started month of the period in progress.
 * Per period (R3): months count from its start in calendar months, a month is used once it has started, and the refund
 * is `floor(invoice.amountKes x unusedMonths / monthsInPeriod)` of the PAID SUBSCRIPTION invoice its row names. A prepaid
 * period not yet started refunds in full.
 *
 * Refused, with nothing written: the company or its subscription is unknown; it is not ACTIVE (no paid period in
 * progress: a trial, grace, read-only or cancelled company); `TERMS_OBJECTION` when the period in progress is MONTHLY (O1:
 * the plan just ends at the end of the paid month; the interval is the period in progress's, fix round 1 M1); the record does not match (above); an invoice is not a PAID SUBSCRIPTION invoice; or
 * nothing is unused (a second run, or a monthly plan with no prepaid period).
 *
 * `--execute`, in ONE transaction under the company lock (FOR NO KEY UPDATE, as BillingService takes it): the
 * subscription's `periodEndsAt` and `cancelsAt` become the cutoff and `interval` that of the period in progress (a scheduled cancel the manager can still undo, but
 * the refunded time cannot come back), `cancelledAt` is kept or set to now, `periodStartsAt` becomes the start of the
 * period in progress and `earlierPeriodStarts` empty (the unstarted starts are dropped); every OPEN invoice is voided
 * (`INVOICE_VOIDED`, reason REFUNDED), as a cancel voids them; and `SUBSCRIPTION_REFUND_RECORDED` is audited with a null
 * actor (no company user acted), the reason, the cutoff, the months and KES per period and in total, and the Paystack
 * refund reference when given.
 */

export interface RefundDeps {
  prisma: PrismaService;
  audit: AuditService;
  /** The published versions; the latest `terms_versions` row when omitted (a test passes its own). */
  legal?: LegalVersions | null;
}

export interface RefundArgs {
  company: string;
  reason: RefundReason;
  execute: boolean;
  /** Required with `execute`: the KES refunded by hand, which must equal the computed total. */
  expectKes?: number;
  /** The Paystack refund reference, stored in the audit row. */
  paystackRef?: string;
}

/** How a period was paid: where to refund it (fix round 1, M8). */
export interface PaymentLine {
  method: string;
  provider: string | null;
  providerRef: string | null;
  amountKes: number;
}

/** A paid add-on in the period in progress, not included in the refund (R3; fix round 1, M9). */
export interface ExcludedLine {
  invoiceNumber: number;
  kind: string;
  amountKes: number;
  paidAt: Date | null;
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
  payments: PaymentLine[];
}

/** Which periods are refunded (final review, I1); see the header. */
export type RefundRule = 'PREPAID_ONLY' | 'UNUSED_MONTHS';

export interface RefundResult {
  companyId: string;
  companyName: string;
  subscriptionId: string;
  reason: RefundReason;
  rule: RefundRule;
  /**
   * The new `periodEndsAt` and `cancelsAt`: under UNUSED_MONTHS the end of the last started month of the period in
   * progress; under PREPAID_ONLY the end of the period in progress.
   */
  cutoff: Date;
  /** The periods with unused months, in order. */
  periods: RefundPeriodLine[];
  unusedMonths: number;
  refundKes: number;
  executed: boolean;
  voidedInvoices: number;
  notIncluded: ExcludedLine[];
  /** The published version and when it takes effect for this company; null while none is published. */
  terms: { version: string; material: boolean; effectiveAt: Date } | null;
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
  if (args.execute && (args.expectKes === undefined || !Number.isSafeInteger(args.expectKes) || args.expectKes < 0)) {
    throw new Error('invalid input: --execute needs --expect-kes <whole KES refunded in Paystack>');
  }
  if (args.paystackRef !== undefined && !/^[\w.:-]{1,100}$/.test(args.paystackRef)) throw new Error('invalid input: --paystack-ref (letters, digits, . _ : -; at most 100)');
  const company = companyId.data;
  const legal = deps.legal === undefined ? await new LegalVersionsProvider(deps.prisma).current() : deps.legal;

  return deps.prisma.runInTenant(systemTenantContext(company), async (db) => {
    const locked = await db.$queryRaw<{ id: string; name: string }[]>`SELECT id, name FROM companies WHERE id = ${company}::uuid FOR NO KEY UPDATE`;
    if (locked.length !== 1) throw new Error(`refusing: no company ${company}`);
    const companyName = locked[0]!.name;
    const sub = await db.subscription.findFirst({ where: { companyId: company } });
    if (!sub) throw new Error(`refusing: company ${company} has no subscription`);
    const status = resolveSubscription(sub, now).status;
    if (status !== 'ACTIVE' || !sub.periodEndsAt) throw new Error(`refusing: no paid period in progress (the subscription is ${status}); nothing to refund`);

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
    // O1 (fix round 1, M1): the interval of the period in progress decides. It is also the interval of the period that is
    // left: a dropped prepaid period may have changed it, and the interval prices upgrades and extra seats for the rest of
    // the period in progress.
    const interval = first.interval ?? sub.interval;
    if (args.reason === 'TERMS_OBJECTION' && interval === 'MONTHLY') {
      throw new Error('refusing: TERMS_OBJECTION on a MONTHLY plan is not refunded (O1); the plan ends at the end of the paid month when the customer cancels');
    }

    // Every period after the first starts at the end of the one before, so after the first: none has started.
    const rule: RefundRule = (args.reason === 'FORGOT_TO_CANCEL' || args.reason === 'WRONG_PLAN') && periods.length > 1 ? 'PREPAID_ONLY' : 'UNUSED_MONTHS';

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
        if (rule === 'PREPAID_ONLY') {
          cutoff = p.end; // the period in progress keeps its paid time
          continue;
        }
        const end = addCalendarMonths(p.start, months.used);
        cutoff = end.getTime() < p.end.getTime() ? end : p.end;
      }
      if (months.unused === 0) continue;
      const payments = await db.payment.findMany({
        where: { companyId: company, invoiceId: p.invoiceId },
        orderBy: { paidAt: 'asc' },
        select: { method: true, provider: true, providerRef: true, amountKes: true },
      });
      lines.push({
        payments,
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

    const notIncluded = (
      await db.invoice.findMany({
        where: { companyId: company, status: 'PAID', kind: { in: ['UPGRADE', 'EXTRA_SEAT', 'EXTRA_PROJECT'] }, paidAt: { gte: first.start } },
        orderBy: { number: 'asc' },
        select: { number: true, kind: true, amountKes: true, paidAt: true },
      })
    ).map((i) => ({ invoiceNumber: i.number, kind: i.kind, amountKes: i.amountKes, paidAt: i.paidAt }));
    const terms = legal
      ? {
          version: legal.terms,
          material: legal.material,
          effectiveAt: termsEffectiveAt(legal, sub, await coveredBeforeNotice(db, sub.id, new Date(Date.parse(legal.termsNoticeFrom)))),
        }
      : null;

    const result: RefundResult = {
      companyId: company,
      companyName,
      subscriptionId: sub.id,
      reason: args.reason,
      rule,
      cutoff,
      periods: lines,
      unusedMonths,
      refundKes,
      executed: false,
      voidedInvoices: 0,
      notIncluded,
      terms,
    };
    if (!args.execute) return result;
    if (args.expectKes !== refundKes) {
      throw new Error(
        `refusing: --expect-kes ${args.expectKes} does not match the computed refund KES ${refundKes}; nothing was changed. Run the dry run again (a month may have started) and settle the difference by hand (docs/runbooks/refunds.md).`,
      );
    }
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
        rule,
        ...(args.paystackRef !== undefined ? { paystackRef: args.paystackRef } : {}),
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
  const paid = (p: PaymentLine) => `${p.method} ${p.provider ?? 'no provider'} ${p.providerRef ?? 'no reference'} (KES ${p.amountKes})`;
  return [
    `Company ${r.companyName} (${r.companyId}), reason ${r.reason}:`,
    r.rule === 'PREPAID_ONLY'
      ? 'Rule: prepaid periods only (FORGOT_TO_CANCEL or WRONG_PLAN with a paid period not yet started): those are refunded in full; the period in progress keeps its paid time to its end.'
      : 'Rule: unused whole months (the period in progress from the next month, and any prepaid periods in full).',
    ...r.periods.flatMap((l) => [
      `  ${formatInvoiceNumber(l.invoiceNumber)} (KES ${l.amountKes}), ${day(l.periodStartsAt)} to ${day(l.periodEndsAt)}: ${l.unusedMonths} of ${l.monthsInPeriod} months unused, refund KES ${l.refundKes}`,
      `    paid by: ${l.payments.length ? l.payments.map(paid).join('; ') : 'no payment row on record'}`,
    ]),
    `Total: ${r.unusedMonths} months, KES ${r.refundKes}. Access ends ${r.cutoff.toISOString()} (${r.rule === 'PREPAID_ONLY' ? 'the end of the period in progress' : 'the end of the last started month'}).`,
    r.notIncluded.length
      ? `Not included (add-ons paid in the period in progress; the owner decides): ${r.notIncluded
          .map((i) => `${formatInvoiceNumber(i.invoiceNumber)} ${i.kind} KES ${i.amountKes}${i.paidAt ? ` paid ${day(i.paidAt)}` : ''}`)
          .join('; ')}`
      : 'Not included: no add-on payments in the period in progress.',
    r.terms
      ? `Terms: version ${r.terms.version} (${r.terms.material ? 'material' : 'minor'}) takes effect for this company on ${r.terms.effectiveAt.toISOString()} (information only).`
      : 'Terms: not published (no terms_versions row).',
  ].join('\n');
}

/** `--company x --reason y [--execute]` (or the `--flag=value` form). */
export function parseArgs(argv: string[]): { company?: string; reason?: string; expectKes?: string; paystackRef?: string; execute: boolean } {
  const out: { company?: string; reason?: string; expectKes?: string; paystackRef?: string; execute: boolean } = { execute: false };
  const keys: Record<string, 'company' | 'reason' | 'expectKes' | 'paystackRef'> = { company: 'company', reason: 'reason', 'expect-kes': 'expectKes', 'paystack-ref': 'paystackRef' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--execute') {
      out.execute = true;
      continue;
    }
    const m = /^--(company|reason|expect-kes|paystack-ref)(?:=(.*))?$/.exec(argv[i]!);
    if (m) out[keys[m[1]!]!] = m[2] ?? argv[++i];
  }
  return out;
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.company || !parsed.reason) {
    throw new Error(`usage: billing:refund-unused --company <uuid> --reason ${REFUND_REASONS.join('|')} [--execute --expect-kes <n> [--paystack-ref <ref>]]`);
  }
  if (parsed.execute && (parsed.expectKes === undefined || !/^\d+$/.test(parsed.expectKes))) {
    throw new Error('invalid input: --execute needs --expect-kes <whole KES refunded in Paystack> (from the dry run)');
  }
  logToStderr();
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard; its log line goes to stderr
    const done = await refundUnused(
      {
        company: parsed.company,
        reason: parsed.reason as RefundReason,
        execute: parsed.execute,
        ...(parsed.expectKes !== undefined ? { expectKes: Number(parsed.expectKes) } : {}),
        ...(parsed.paystackRef !== undefined ? { paystackRef: parsed.paystackRef } : {}),
      },
      { prisma, audit: new AuditService(prisma) },
      new Date(),
    );
    if (!done.executed) {
      console.log(`${formatRefund(done)}\nDRY RUN: nothing was changed. Refund KES ${done.refundKes} by the payment's channel first, then add --execute --expect-kes ${done.refundKes} [--paystack-ref <ref>].`);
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
