import { userInfo } from 'node:os';
import { DAY_MS, PlanId, resolveSubscription, type PlanIdValue, type PlatformAuditAction, type SubscriptionTimes } from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../src/audit/audit.service';
import { safeTrace } from '../src/common/errors/safe-error';
import { EntitlementsService, type DowngradeFit } from '../src/entitlements/entitlements.service';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';
import type { AuditActionCode } from '../src/reports/report-labels';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { logToStderr } from './privacy-user-export';

/**
 * M19 (T4, HANDOVER item 15, checklist 24 "plan override, extend trial"; rulings M19-e, M19-f; D-180): the operator's
 * subscription override. Run with production database access (docs/runbooks/subscription-override.md):
 *
 *   pnpm --filter @raseed/api billing:override --company <uuid> (--trial-ends <ISO instant> | --trial-days N |
 *       [--plan BASIC|PROFESSIONAL|ENTERPRISE] [--period-ends <ISO instant> [--allow-shorten]]) --reason "<text>"
 *       [--execute] [--by <operator>]
 *   (in the image: node dist/scripts/billing-override.js ...)
 *
 * Without `--execute` it is a dry run: the same lock, read, rules and plan-fit check, then nothing is written. A refusal
 * writes nothing, in a dry run as well. The rules (`planOverride`, pure):
 * - no subscription, or one stored or resolved CANCELLED (a scheduled cancel past its date included), is refused:
 *   reactivation is a payment (`POST /platform/companies/:id/payments`);
 * - a trial (`--trial-ends`, or `--trial-days` 1..30 added to the later of now and the trial end) only on a company that
 *   never paid (`periodEndsAt` null), ending after now and within 90 days: TRIALING, no grace. It revives a lapsed trial;
 * - a period end (`--period-ends`) only on a company that has paid, after now and within 400 days, never earlier than
 *   the current end unless `--allow-shorten`: ACTIVE, no grace; a scheduled cancel moves with it (`cancelsAt` stays at
 *   the end of the paid time, as `planCancel` sets it). The period starts, `cancelledAt` and the interval are untouched;
 * - a plan (`--plan`) other than the current one; under the company lock the usage must fit it (`downgradeFit`), else
 *   refused with the details. `extraProjects` is untouched.
 * The override is not a payment: no invoice, no payment and no SUBSCRIPTION_RENEWED row, so `billing:refund` never offers
 * granted time back (it counts only to each payment's own paid end), the trial-to-paid metric does not move, and the
 * next renewal starts at the granted `periodEndsAt`. A paid extension is a recorded payment instead.
 *
 * `--execute`, in ONE tenant transaction (system context, the app role under RLS) under the company lock: the
 * subscription columns (compare-and-set), every OPEN invoice voided (`INVOICE_VOIDED`, reason OVERRIDDEN) when a plan or
 * period op is given (a trial op voids nothing), and the tenant SUBSCRIPTION_OVERRIDDEN row (null actor; `before` and
 * `after` the columns, plus `{ via: 'cli', ops }`: the customer's managers read this row, so the reason and the operator
 * are not in it). After the commit, the platform SUBSCRIPTION_OVERRIDDEN row (`{ via, by, reason, ops,
 * voidedInvoices }`) through `recordPlatformAuditStrict`: if it fails, the command exits 1 and says the change committed
 * without it (M19-f). Built by hand because tsx emits no decorator metadata (as legal-publish.ts).
 */

export type OverrideOp = { kind: 'trial'; until: Date } | { kind: 'trialDays'; days: number } | { kind: 'plan'; planId: PlanIdValue } | { kind: 'period'; until: Date };

export type OverrideRefusal =
  | 'NO_SUBSCRIPTION'
  | 'CANCELLED'
  | 'TRIAL_ON_PAID'
  | 'PERIOD_ON_TRIAL'
  | 'DATE_NOT_FUTURE'
  | 'DATE_TOO_FAR'
  | 'PERIOD_SHORTENS'
  | 'PERIOD_BEFORE_START'
  | 'PLAN_UNCHANGED'
  | 'PLAN_DOES_NOT_FIT'
  | 'REASON_INVALID';

/** `periodStartsAt` is read only for PERIOD_BEFORE_START (fix round 1, M1); absent means unknown. */
export type OverrideRow = SubscriptionTimes & { planId: PlanIdValue; periodStartsAt?: Date | null };

/** The subscription columns an override writes. */
export interface OverrideSet {
  status?: 'TRIALING' | 'ACTIVE';
  trialEndsAt?: Date;
  periodEndsAt?: Date;
  graceEndsAt?: null;
  cancelsAt?: Date;
  planId?: PlanIdValue;
  /**
   * Fix round 1 (I1, D-146/M17-f "one export per lapse"): a revival from READ_ONLY resets the export flags, as a paid
   * renewal from READ_ONLY does (`BillingService` `resetsExport`).
   */
  exportRequestedAt?: null;
  exportUsed?: false;
}

export type OverridePlan = { kind: 'ok'; set: OverrideSet } | { kind: 'refuse'; reason: Exclude<OverrideRefusal, 'REASON_INVALID' | 'NO_SUBSCRIPTION' | 'PLAN_DOES_NOT_FIT'> };

export interface OverrideArgs {
  company: string;
  ops: OverrideOp[];
  reason: string;
  execute: boolean;
  /** The operator, in the platform row only. */
  by: string;
  /** A3: `--allow-shorten`, lets `--period-ends` fall before the current period end. */
  allowShorten?: boolean;
}

export interface OverrideDeps {
  prisma: PrismaService;
  audit: AuditService;
  directory: PlatformDirectoryService;
}

export interface OverrideResult {
  executed: boolean;
  companyId: string;
  companyName: string;
  /** The company's zone, so the dry run shows the local day of each instant. */
  timezone: string;
  before: OverrideRow;
  after: OverrideRow;
  /** The OPEN invoices at the time of the run. */
  openInvoices: number;
  /** A3: whether the run voids them (a plan or period op; a trial op voids nothing). */
  voidsInvoices: boolean;
  /** Fix round 1 (I1): the export flags are reset (a revival from READ_ONLY). */
  resetsExport: boolean;
  /** The platform row's details, also printed when its write fails (fix round 1, M2). Null in a dry run. */
  platformDetails: { via: 'cli'; by: string; reason: string; ops: ReturnType<typeof opsJson>; voidedInvoices: number } | null;
  voidedInvoices: number;
  platformAudit: 'written' | 'failed' | 'not-run';
}

/** A trial ends at most this far ahead (M19-e). */
export const TRIAL_MAX_DAYS = 90;
/** `--trial-days` is 1 to this. */
export const TRIAL_DAYS_MAX = 30;
/** A period ends at most this far ahead (M19-e). */
export const PERIOD_MAX_DAYS = 400;
export const REASON_MIN = 10;
export const REASON_MAX = 300;

const OVERRIDDEN_ACTION: AuditActionCode = 'SUBSCRIPTION_OVERRIDDEN';
/** The platform code, held in a constant as legal-publish.ts does. */
const OVERRIDDEN_PLATFORM: PlatformAuditAction = 'SUBSCRIPTION_OVERRIDDEN';
const VOIDED_ACTION: AuditActionCode = 'INVOICE_VOIDED';
const PLAN_IDS = Object.values(PlanId) as PlanIdValue[];
const uuid = z.string().uuid();

const REFUSAL_TEXT: Record<OverrideRefusal, string> = {
  NO_SUBSCRIPTION: 'the company has no subscription',
  CANCELLED: 'the company is cancelled (or its scheduled cancel has taken effect); reactivation is a payment (POST /platform/companies/:id/payments)',
  TRIAL_ON_PAID: 'a trial is only for a company that has never paid (periodEndsAt is set); use --period-ends',
  PERIOD_ON_TRIAL: 'a period end is only for a company that has paid (periodEndsAt is null); use --trial-ends or --trial-days',
  DATE_NOT_FUTURE: 'the new end must be after now',
  DATE_TOO_FAR: `the new end is too far ahead (a trial at most ${TRIAL_MAX_DAYS} days, a period at most ${PERIOD_MAX_DAYS} days from now)`,
  PERIOD_SHORTENS: 'the new period end is before the current one; add --allow-shorten if that is meant',
  PERIOD_BEFORE_START: 'the new period end is at or before the start of the paid period on record (a prepaid period still ahead); refund that period instead',
  PLAN_UNCHANGED: 'the company is already on that plan',
  PLAN_DOES_NOT_FIT: "the company's usage does not fit that plan",
  REASON_INVALID: `--reason must be ${REASON_MIN} to ${REASON_MAX} characters (no personal details: the reason is kept in the append-only audit)`,
};

/** The Error a refusal throws: `refusing: <CODE>: <text>`. */
export function refusal(code: OverrideRefusal, detail?: string): Error {
  return new Error(`refusing: ${code}: ${REFUSAL_TEXT[code]}${detail ? `. ${detail}` : ''}`);
}

/** M19-e: the trimmed reason, 10 to 300 characters; otherwise throws `invalid input: REASON_INVALID ...`. */
export function checkReason(raw: string): string {
  const t = raw.trim();
  if (t.length < REASON_MIN || t.length > REASON_MAX) throw new Error(`invalid input: REASON_INVALID: ${REFUSAL_TEXT.REASON_INVALID}`);
  return t;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/** Only a UTC ISO instant (`2027-01-31T21:00:00Z`, or with milliseconds), as `parseRegisterDate` in tenant-delete.ts. */
export function parseInstant(flag: string, raw: string): Date {
  const at = new Date(raw);
  const match = ISO_INSTANT.exec(raw);
  const canonical = match ? `${raw.slice(0, 19)}${match[1] ?? '.000'}Z` : null;
  if (canonical === null || Number.isNaN(at.getTime()) || at.toISOString() !== canonical) {
    throw new Error(`invalid input: ${flag} needs a UTC ISO instant, e.g. 2027-01-31T21:00:00Z (21:00 UTC is midnight in Nairobi)`);
  }
  return at;
}

/** DATE_NOT_FUTURE or DATE_TOO_FAR for an end at `until`, or null. */
function window(until: Date, now: Date, maxDays: number): 'DATE_NOT_FUTURE' | 'DATE_TOO_FAR' | null {
  if (until.getTime() <= now.getTime()) return 'DATE_NOT_FUTURE';
  if (until.getTime() > now.getTime() + maxDays * DAY_MS) return 'DATE_TOO_FAR';
  return null;
}

/**
 * M19-e: what the ops do to `row` at `now`, or the refusal. Pure; the caller refuses a missing row and checks the plan's
 * fit under the company lock. A trial op and a period op never combine: one of them is always refused.
 */
export function planOverride(row: OverrideRow, ops: OverrideOp[], now: Date, opts: { allowShorten?: boolean } = {}): OverridePlan {
  if (ops.length === 0) throw new Error('invalid input: give --trial-ends, --trial-days, --plan or --period-ends');
  const kinds = ops.map((o) => (o.kind === 'trialDays' ? 'trial' : o.kind));
  if (new Set(kinds).size !== kinds.length) throw new Error('invalid input: one trial, one plan and one period op at most');
  const resolved = resolveSubscription(row, now).status;
  if (row.status === 'CANCELLED' || resolved === 'CANCELLED') return { kind: 'refuse', reason: 'CANCELLED' };
  const set: OverrideSet = {};
  for (const op of ops) {
    switch (op.kind) {
      case 'trial':
      case 'trialDays': {
        if (row.periodEndsAt !== null) return { kind: 'refuse', reason: 'TRIAL_ON_PAID' };
        let until: Date;
        if (op.kind === 'trialDays') {
          if (!Number.isSafeInteger(op.days) || op.days < 1 || op.days > TRIAL_DAYS_MAX) throw new Error(`invalid input: --trial-days must be a whole number from 1 to ${TRIAL_DAYS_MAX}`);
          until = new Date(Math.max(now.getTime(), row.trialEndsAt?.getTime() ?? 0) + op.days * DAY_MS);
        } else {
          until = op.until;
        }
        const bad = window(until, now, TRIAL_MAX_DAYS);
        if (bad) return { kind: 'refuse', reason: bad };
        set.status = 'TRIALING';
        set.trialEndsAt = until;
        set.graceEndsAt = null;
        break;
      }
      case 'period': {
        if (row.periodEndsAt === null) return { kind: 'refuse', reason: 'PERIOD_ON_TRIAL' };
        const bad = window(op.until, now, PERIOD_MAX_DAYS);
        if (bad) return { kind: 'refuse', reason: bad };
        if (!opts.allowShorten && op.until.getTime() < row.periodEndsAt.getTime()) return { kind: 'refuse', reason: 'PERIOD_SHORTENS' };
        // Fix round 1 (M1): even with --allow-shorten, never before the start of the last paid period on record.
        if (row.periodStartsAt && op.until.getTime() <= row.periodStartsAt.getTime()) return { kind: 'refuse', reason: 'PERIOD_BEFORE_START' };
        set.status = 'ACTIVE';
        set.periodEndsAt = op.until;
        set.graceEndsAt = null;
        // Past the CANCELLED refusal, a `cancelsAt` on the row is still ahead: a scheduled cancel (`cancelScheduled`).
        // It stays at the end of the paid time, as `planCancel` would set it.
        if (row.cancelsAt !== null) set.cancelsAt = op.until;
        break;
      }
      case 'plan':
        if (op.planId === row.planId) return { kind: 'refuse', reason: 'PLAN_UNCHANGED' };
        set.planId = op.planId;
        break;
    }
  }
  // Fix round 1 (I1): a trial or period op revives a READ_ONLY company, so its next lapse gets its own export.
  if (set.status !== undefined && resolved === 'READ_ONLY') {
    set.exportRequestedAt = null;
    set.exportUsed = false;
  }
  return { kind: 'ok', set };
}

const iso = (d: Date | null) => d?.toISOString() ?? null;
const rowJson = (r: OverrideRow) => ({
  status: r.status,
  planId: r.planId,
  trialEndsAt: iso(r.trialEndsAt),
  periodEndsAt: iso(r.periodEndsAt),
  graceEndsAt: iso(r.graceEndsAt),
  cancelsAt: iso(r.cancelsAt),
});
/** The ops as the audit rows keep them. */
export const opsJson = (ops: OverrideOp[]) =>
  ops.map((o) => (o.kind === 'trialDays' ? { kind: o.kind, days: o.days } : o.kind === 'plan' ? { kind: o.kind, planId: o.planId } : { kind: o.kind, until: o.until.toISOString() }));

export async function overrideSubscription(args: OverrideArgs, deps: OverrideDeps, now: Date): Promise<OverrideResult> {
  if (!uuid.safeParse(args.company).success) throw new Error('invalid input: --company must be a uuid');
  const reason = checkReason(args.reason);
  const company = args.company;
  const entitlements = new EntitlementsService(deps.prisma);
  const voids = args.ops.some((o) => o.kind === 'plan' || o.kind === 'period');

  const result = await deps.prisma.runInTenant(systemTenantContext(company), async (db): Promise<OverrideResult> => {
    // RLS shows only this company's row: an unknown id finds nothing.
    const found = await db.company.findFirst({ where: { id: company }, select: { name: true, timezone: true } });
    if (!found) throw new Error(`refusing: no company ${company}`);
    await entitlements.lockCompany();
    const sub = await db.subscription.findFirst({ where: { companyId: company } });
    if (!sub) throw refusal('NO_SUBSCRIPTION');
    const before: OverrideRow = {
      status: sub.status,
      planId: sub.planId as PlanIdValue,
      trialEndsAt: sub.trialEndsAt,
      periodEndsAt: sub.periodEndsAt,
      graceEndsAt: sub.graceEndsAt,
      cancelsAt: sub.cancelsAt,
      periodStartsAt: sub.periodStartsAt,
    };
    const plan = planOverride(before, args.ops, now, { allowShorten: args.allowShorten === true });
    if (plan.kind === 'refuse') throw refusal(plan.reason);
    if (plan.set.planId !== undefined) {
      const target = await db.plan.findUnique({ where: { id: plan.set.planId }, select: { maxProjects: true, seatsPerProject: true } });
      if (!target) throw new Error(`refusing: no plan ${plan.set.planId}`);
      const fit: DowngradeFit = await entitlements.downgradeFit(target);
      if (!fit.fits) throw refusal('PLAN_DOES_NOT_FIT', `details: ${JSON.stringify(fit.details)}`);
    }
    const { exportRequestedAt: _e, exportUsed: _u, ...columns } = plan.set;
    const after: OverrideRow = { ...before, ...columns };
    const resetsExport = plan.set.exportUsed === false;
    const open = await db.invoice.findMany({ where: { companyId: company, status: 'OPEN' }, select: { id: true, number: true, kind: true } });
    const base: OverrideResult = {
      executed: false,
      companyId: company,
      companyName: found.name,
      timezone: found.timezone,
      before,
      after,
      openInvoices: open.length,
      voidsInvoices: voids,
      resetsExport,
      voidedInvoices: 0,
      platformAudit: 'not-run',
      platformDetails: null,
    };
    if (!args.execute) return base;

    const { count } = await db.subscription.updateMany({
      where: {
        id: sub.id,
        status: sub.status,
        planId: sub.planId,
        trialEndsAt: sub.trialEndsAt,
        periodEndsAt: sub.periodEndsAt,
        cancelsAt: sub.cancelsAt,
      },
      data: plan.set,
    });
    if (count !== 1) throw new Error('refusing: the subscription changed while this ran; run it again');

    let voided = 0;
    if (voids) {
      // As a cancel and a refund do: an open quote priced on the old plan or period must not be paid afterwards.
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
          after: { status: 'VOID', number: inv.number, kind: inv.kind, reason: 'OVERRIDDEN' },
        });
      }
    }
    // A3: the customer's managers read this row (AuditLog.tsx), so it carries no reason and no operator.
    await deps.audit.record({
      action: OVERRIDDEN_ACTION,
      entity: 'Subscription',
      entityId: sub.id,
      actorId: null,
      // As SUBSCRIPTION_RENEWED shows a reset: the flags before and after, only when they are reset.
      before: { ...rowJson(before), ...(resetsExport ? { exportRequestedAt: iso(sub.exportRequestedAt), exportUsed: sub.exportUsed } : {}) },
      after: { ...rowJson(after), ...(resetsExport ? { exportRequestedAt: null, exportUsed: false } : {}), via: 'cli', ops: opsJson(args.ops) },
    });
    return { ...base, executed: true, voidedInvoices: voided, platformDetails: { via: 'cli', by: args.by, reason, ops: opsJson(args.ops), voidedInvoices: voided } };
  });
  if (!result.executed || !result.platformDetails) return result;

  // M19-f: after the commit, on the platform connection; a failure is reported, never swallowed.
  try {
    await deps.directory.recordPlatformAuditStrict({ platformAdminId: null, action: OVERRIDDEN_PLATFORM, companyId: company, details: result.platformDetails });
    return { ...result, platformAudit: 'written' };
  } catch (error) {
    process.stderr.write(`platform audit write failed: ${safeTrace(error)}\n`);
    return { ...result, platformAudit: 'failed' };
  }
}

/** An instant, with its local time in the company's zone. */
function when(d: Date | null, timezone: string): string {
  if (!d) return 'none';
  const local = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  return `${d.toISOString()} (${local} ${timezone})`;
}

/** The plan as the operator reads it. */
export function formatOverride(r: OverrideResult, now: Date): string {
  const fields: (keyof OverrideRow)[] = ['status', 'planId', 'trialEndsAt', 'periodEndsAt', 'graceEndsAt', 'cancelsAt'];
  const show = (row: OverrideRow, k: keyof OverrideRow) => {
    const v = row[k];
    return v instanceof Date || v === null ? when(v, r.timezone) : String(v);
  };
  const changed = fields.filter((k) => show(r.before, k) !== show(r.after, k));
  const lines = [
    `Company ${r.companyName} (${r.companyId}), zone ${r.timezone}:`,
    `Now: ${resolveSubscription(r.before, now).status} on ${r.before.planId}. After: ${resolveSubscription(r.after, now).status} on ${r.after.planId}.`,
    ...changed.map((k) => `  ${k}: ${show(r.before, k)} -> ${show(r.after, k)}`),
    r.voidsInvoices
      ? `Open invoices voided: ${r.executed ? r.voidedInvoices : `${r.openInvoices} (on --execute)`}.`
      : 'Open invoices: left as they are (a trial op voids nothing).',
    ...(r.resetsExport ? ['Export: the one-export-per-lapse flags are reset (the company leaves READ_ONLY), as a paid renewal resets them.'] : []),
    'No payment, invoice or renewal is recorded: billing:refund never offers this time back, and the next renewal starts at the period end.',
  ];
  return lines.join('\n');
}

/** What `main` prints, and the error it exits 1 with (M19-f: a committed change without its platform row). */
export function finish(r: OverrideResult, now: Date): { out: string; error: string | null } {
  const plan = formatOverride(r, now);
  if (!r.executed) return { out: `${plan}\nDRY RUN: nothing was changed. Add --execute to apply it.`, error: null };
  const out = `${plan}\nRecorded: the subscription, ${r.voidedInvoices} open invoice(s) voided, and the tenant audit row SUBSCRIPTION_OVERRIDDEN. Tell the customer (docs/runbooks/subscription-override.md).`;
  if (r.platformAudit === 'written') return { out: `${out}\nPlatform audit row written.`, error: null };
  return {
    out,
    error:
      `committed; platform audit row not written: the override of company ${r.companyId} is in the database and in the tenant audit, ` +
      'but not in the platform audit. Record it by hand (docs/runbooks/subscription-override.md); do NOT run the command again. ' +
      `The platform row's details: ${JSON.stringify(r.platformDetails)}`,
  };
}

type Parsed = {
  company?: string;
  trialEnds?: string;
  trialDays?: string;
  plan?: string;
  periodEnds?: string;
  reason?: string;
  by?: string;
  execute: boolean;
  allowShorten: boolean;
};
const FLAGS: Record<string, Exclude<keyof Parsed, 'execute' | 'allowShorten'>> = {
  company: 'company',
  'trial-ends': 'trialEnds',
  'trial-days': 'trialDays',
  plan: 'plan',
  'period-ends': 'periodEnds',
  reason: 'reason',
  by: 'by',
};
const USAGE =
  'usage: billing:override --company <uuid> (--trial-ends <ISO instant> | --trial-days N | [--plan BASIC|PROFESSIONAL|ENTERPRISE] [--period-ends <ISO instant> [--allow-shorten]]) ' +
  '--reason "<text>" [--execute] [--by <operator>]\n' +
  `  --reason: ${REASON_MIN} to ${REASON_MAX} characters, no personal details: the reason is kept in the append-only audit.`;

/**
 * `--flag value` or `--flag=value`; `--execute` and `--allow-shorten` alone. Refuses an unknown or repeated flag, a
 * missing `--company` or `--reason`, no op, a trial op with a period op, both trial flags, and `--allow-shorten`
 * without `--period-ends`.
 */
export function parseArgs(argv: string[]): Parsed {
  const out: Parsed = { execute: false, allowShorten: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--execute' || a === '--allow-shorten') {
      out[a === '--execute' ? 'execute' : 'allowShorten'] = true;
      continue;
    }
    const m = /^--([a-z-]+)(?:=(.*))?$/s.exec(a);
    const key = m ? FLAGS[m[1]!] : undefined;
    if (!m || !key) throw new Error(`invalid input: unknown argument ${a}`);
    if (out[key] !== undefined) throw new Error(`invalid input: --${m[1]} is given twice`);
    if (m[2] !== undefined) {
      out[key] = m[2];
      continue;
    }
    // A flag needs a value; the next flag is never taken as one (use --flag=value for a value starting with --).
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`invalid input: --${m[1]} needs a value`);
    out[key] = value;
    i++;
  }
  if (!out.company || out.reason === undefined) throw new Error(USAGE);
  if (out.trialEnds !== undefined && out.trialDays !== undefined) throw new Error('invalid input: give --trial-ends or --trial-days, not both');
  if ((out.trialEnds !== undefined || out.trialDays !== undefined) && out.periodEnds !== undefined) {
    throw new Error('invalid input: a trial (--trial-ends, --trial-days) and --period-ends never combine: a company has either never paid or paid');
  }
  if (out.trialEnds === undefined && out.trialDays === undefined && out.plan === undefined && out.periodEnds === undefined) throw new Error(USAGE);
  if (out.allowShorten && out.periodEnds === undefined) throw new Error('invalid input: --allow-shorten goes with --period-ends');
  return out;
}

/** The command line as `overrideSubscription` takes it. */
export function toOverrideArgs(parsed: Parsed, operator: string): OverrideArgs {
  const reason = checkReason(parsed.reason ?? '');
  const ops: OverrideOp[] = [];
  if (parsed.trialEnds !== undefined) ops.push({ kind: 'trial', until: parseInstant('--trial-ends', parsed.trialEnds) });
  if (parsed.trialDays !== undefined) {
    const days = /^\d{1,2}$/.test(parsed.trialDays) ? Number(parsed.trialDays) : NaN;
    if (!(days >= 1 && days <= TRIAL_DAYS_MAX)) throw new Error(`invalid input: --trial-days must be a whole number from 1 to ${TRIAL_DAYS_MAX}`);
    ops.push({ kind: 'trialDays', days });
  }
  if (parsed.plan !== undefined) {
    if (!PLAN_IDS.includes(parsed.plan as PlanIdValue)) throw new Error(`invalid input: --plan must be one of ${PLAN_IDS.join(', ')}`);
    ops.push({ kind: 'plan', planId: parsed.plan as PlanIdValue });
  }
  if (parsed.periodEnds !== undefined) ops.push({ kind: 'period', until: parseInstant('--period-ends', parsed.periodEnds) });
  const by = (parsed.by ?? operator).trim();
  if (by.length === 0 || by.length > 100) throw new Error('invalid input: --by must be 1 to 100 characters');
  return { company: parsed.company!, ops, reason, execute: parsed.execute, by, ...(parsed.allowShorten ? { allowShorten: true } : {}) };
}

async function main(): Promise<void> {
  const args = toOverrideArgs(parseArgs(process.argv.slice(2)), userInfo().username);
  logToStderr();
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard; its log line goes to stderr
    const now = new Date();
    const done = await overrideSubscription(args, { prisma, audit: new AuditService(prisma), directory: new PlatformDirectoryService(prisma) }, now);
    const { out, error } = finish(done, now);
    console.log(out);
    if (error) throw new Error(error);
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // As billing-refund.ts: refusals and usage are plain Errors for the operator; anything else through safeTrace.
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
