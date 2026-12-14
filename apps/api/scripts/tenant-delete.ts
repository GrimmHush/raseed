import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { DAY_MS, GRACE_DAYS, resolveSubscription, type PlatformAuditAction, type SubscriptionStatusValue } from '@raseed/shared';
import { safeTrace } from '../src/common/errors/safe-error';
import { getEnv } from '../src/config/env';
import { PlatformDirectoryService, type DirectoryCompany } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { withUtcSession } from '../src/prisma/utc-session';
import { TENANT_MODELS } from '../src/tenancy/tenant-models';

/**
 * M16 Task 3 (audit-15 L23, L55; owner ruling O1; rulings M16-c/d/e/f): deleting a tenant at the end of its retention
 * window, from the command line. Never automatic. Runbook: docs/runbooks/tenant-deletion.md.
 *
 *   node dist/scripts/tenant-delete.js list                         (pnpm --filter @raseed/api tenant:delete list)
 *   node dist/scripts/tenant-delete.js billing-export <companyId> > billing-<companyId>.json
 *   node dist/scripts/tenant-delete.js <companyId>                  dry run: the verdict and row counts, writes nothing
 *   node dist/scripts/tenant-delete.js <companyId> --execute --billing-saved [--export-offered]
 *
 * O1: a CANCELLED company is eligible 12 months after `cancelledAt`; a formerly paying company 90 days + 12 months
 * after its read-only start; a never-paid trial 6 months after `trialEndsAt`. The read-only start is derived, never
 * stored (M16-f): `resolveSubscription` (packages/shared/src/subscription.ts, the logic SubscriptionService.current
 * runs) must give READ_ONLY now; "never paid" is `periodEndsAt` null on a row stored TRIALING or READ_ONLY (the same
 * test auth.service.ts uses before it restores a trial), and then the start is `trialEndsAt`; otherwise it is the later of `trialEndsAt` and the period
 * end plus GRACE_DAYS. Months are UTC calendar months with the day clamped to the target month (as `addInterval`);
 * the 90 days are exact 24-hour days (D-048).
 *
 * Every per-company command runs as the schema owner (`MIGRATION_DATABASE_URL`, the URL `prisma migrate deploy` and the
 * seed connect with: prisma/schema.prisma `directUrl`, prisma/seed.ts, src/config/env.ts) in ONE transaction with
 * `app.current_company_id` set (M16-e). The owner is NOBYPASSRLS and every tenant table is FORCE RLS, so without that
 * setting it sees, counts and deletes nothing; test/tenant-delete.e2e-spec.ts proves both sides. `--execute` locks
 * the company row (FOR UPDATE, which waits for EntitlementsService.lockCompany and for a payment in flight), re-checks
 * eligibility inside the transaction, runs `DELETE FROM companies WHERE id = $1` (exactly 1 row, or it rolls back),
 * checks every TENANT_MODELS table is empty for the company, and inserts the COMPANY_DELETED platform audit row in
 * the same transaction, as the owner: the table's owner, which the m10 migration revokes nothing from (only PUBLIC,
 * raseed_app, raseed_auth and raseed_platform). Its `details` hold counts, flags and the database role, never a name.
 *
 * `list` reads every company through PlatformDirectoryService.listCompanies (cross-tenant call 4; the owner sees no
 * company without the setting). Companies in JOBS_SKIP_COMPANY_IDS (the synthetic monitoring tenant) are marked
 * `skip: monitoring tenant`, and `--execute` refuses them.
 *
 * M16-c: production CLIs run in the api container, whose disk is lost at the next deploy, so nothing here writes a
 * file: `billing-export` streams the company's invoices and payments as JSON to stdout for the operator to keep, and
 * `--execute` requires `--billing-saved`. NO PRODUCTION --execute until counsel answers whether Raseed must keep its
 * own billing records. M16-d: no tombstone of the signup email is kept.
 */

/** The platform audit code this script writes. A constant, so the web's tenant audit-label scanner does not read it. */
const COMPANY_DELETED: PlatformAuditAction = 'COMPANY_DELETED';

const COUNSEL =
  'NO PRODUCTION --execute until counsel answers whether Raseed must keep its own billing records (M16-c; docs/runbooks/tenant-deletion.md).';

export const USAGE = [
  'usage: tenant:delete list',
  '       tenant:delete billing-export <companyId>      the invoices and payments as JSON on stdout; redirect it to a file you keep',
  '       tenant:delete <companyId>                     dry run: eligibility and row counts per tenant table, writes nothing',
  '       tenant:delete <companyId> --execute --billing-saved [--export-offered]',
  '  --billing-saved   you ran billing-export for this company and kept its output',
  '  --export-offered  the company was offered its data export (not needed when its one export was already served)',
  COUNSEL,
].join('\n');

/** The rule a company is eligible under (owner ruling O1). */
export type DeletionRule = 'cancelled' | 'formerly-paying-read-only' | 'never-paid-trial';

/** The subscription columns the verdict reads. */
export interface RetentionSubscription {
  status: SubscriptionStatusValue;
  trialEndsAt: Date | null;
  periodEndsAt: Date | null;
  graceEndsAt: Date | null;
  cancelledAt: Date | null;
}

export type Verdict =
  | { eligible: true; rule: DeletionRule; since: Date; eligibleFrom: Date }
  | { eligible: false; reason: string; rule?: DeletionRule; since?: Date; eligibleFrom?: Date };

/** `from` plus `months` UTC calendar months, the day clamped to the target month's length (as `addInterval`). */
export function addUtcMonths(from: Date, months: number): Date {
  const day = from.getUTCDate();
  const out = new Date(from.getTime());
  out.setUTCDate(1);
  out.setUTCMonth(out.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, lastDay));
  return out;
}

/**
 * The O1 verdict at `now`. Fails closed: no subscription, or a missing date the rule needs, is never eligible. The
 * effective status comes from `resolveSubscription`, so a lapsed trial still stored as TRIALING counts as read-only.
 */
export function retentionVerdict(sub: RetentionSubscription | null, now: Date): Verdict {
  if (!sub) return { eligible: false, reason: 'the company has no subscription row' };
  const { status } = resolveSubscription(sub, now);
  let rule: DeletionRule;
  let since: Date;
  let eligibleFrom: Date;
  if (status === 'CANCELLED') {
    if (!sub.cancelledAt) return { eligible: false, reason: 'CANCELLED without a cancelledAt date' };
    rule = 'cancelled';
    since = sub.cancelledAt;
    eligibleFrom = addUtcMonths(since, 12);
  } else if (status === 'READ_ONLY') {
    if (sub.periodEndsAt === null) {
      // Never paid only from a trial: a stored ACTIVE or GRACE row without a period end is a data fault, not a trial.
      if (sub.status !== 'TRIALING' && sub.status !== 'READ_ONLY') {
        return { eligible: false, reason: `stored status ${sub.status} without a periodEndsAt date (a data fault): not deleted` };
      }
      if (!sub.trialEndsAt) return { eligible: false, reason: 'READ_ONLY, never paid, without a trialEndsAt date' };
      rule = 'never-paid-trial';
      since = sub.trialEndsAt;
      eligibleFrom = addUtcMonths(since, 6);
    } else {
      const graceEnd = sub.periodEndsAt.getTime() + GRACE_DAYS * DAY_MS;
      rule = 'formerly-paying-read-only';
      since = new Date(Math.max(graceEnd, sub.trialEndsAt?.getTime() ?? graceEnd));
      eligibleFrom = addUtcMonths(new Date(since.getTime() + 90 * DAY_MS), 12);
    }
  } else {
    return { eligible: false, reason: `status is ${status}: only a CANCELLED or READ_ONLY company can be deleted` };
  }
  if (now.getTime() < eligibleFrom.getTime()) {
    return { eligible: false, reason: `${rule} since ${since.toISOString()}: not eligible before ${eligibleFrom.toISOString()}`, rule, since, eligibleFrom };
  }
  return { eligible: true, rule, since, eligibleFrom };
}

// ---------------------------------------------------------------------------------------------------- list

export interface ListedCompany {
  id: string;
  name: string;
  rule: DeletionRule;
  since: Date;
  exportUsed: boolean;
  skip: boolean;
}

/** Every company eligible at `now`, newest first, with the skip-list ones marked. Pages the directory 500 at a time. */
export async function listEligible(directory: PlatformDirectoryService, now: Date, skipIds: readonly string[]): Promise<ListedCompany[]> {
  const skip = new Set(skipIds.map((id) => id.toLowerCase()));
  const out: ListedCompany[] = [];
  let after: { at: Date; id: string } | null = null;
  for (;;) {
    const page: DirectoryCompany[] = await directory.listCompanies({ page: { after, take: 500 } });
    for (const c of page) {
      const verdict = retentionVerdict(c.subscription, now);
      if (!verdict.eligible) continue;
      out.push({ id: c.id, name: c.name, rule: verdict.rule, since: verdict.since, exportUsed: c.subscription?.exportUsed ?? false, skip: skip.has(c.id) });
    }
    if (page.length < 500) return out;
    const last = page[page.length - 1]!;
    after = { at: last.createdAt, id: last.id };
  }
}

/** The `list` table: a header and one line per eligible company. */
export function formatEligibleList(rows: ListedCompany[]): string {
  const header = ['id', 'name', 'rule', 'since', 'export', 'note'];
  const cells = rows.map((r) => [r.id, r.name, r.rule, r.since.toISOString(), r.exportUsed ? 'used' : 'not used', r.skip ? 'skip: monitoring tenant' : '']);
  const widths = header.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i]!.length)));
  const line = (c: string[]) => c.map((v, i) => v.padEnd(widths[i]!)).join('  ').trimEnd();
  return [line(header), ...cells.map(line)].join('\n');
}

// ---------------------------------------------------------------------------------------------------- per company

type Tx = Prisma.TransactionClient;

/** Every TENANT_MODELS table with the column that holds its company, read from the Prisma schema. */
export function tenantTables(): { model: string; table: string; column: string }[] {
  return Object.entries(TENANT_MODELS).map(([model, field]) => {
    const meta = Prisma.dmmf.datamodel.models.find((m) => m.name === model);
    if (!meta) throw new Error(`TENANT_MODELS names an unknown model: ${model}`);
    const column = meta.fields.find((f) => f.name === field);
    if (!column) throw new Error(`${model} has no field ${field}`);
    return { model, table: meta.dbName ?? model, column: column.dbName ?? column.name };
  });
}

/** The owner's connection, in a UTC session (C2, D-119). */
export function ownerClient(url: string = getEnv().MIGRATION_DATABASE_URL): PrismaClient {
  return new PrismaClient({ datasourceUrl: withUtcSession(url) });
}

/** A long transaction: a real tenant's cascade outlives Prisma's 5-second default. */
const TX_TIMEOUT_MS = 10 * 60_000;

/** Runs `fn` in one owner transaction scoped to `companyId` (M16-e). */
async function inCompany<T>(owner: PrismaClient, companyId: string, readOnly: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return owner.$transaction(
    async (tx) => {
      if (readOnly) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyId}, true)`;
      await tx.$executeRaw`SELECT set_config('statement_timeout', ${`${TX_TIMEOUT_MS}ms`}, true), set_config('TimeZone', 'UTC', true)`;
      return fn(tx);
    },
    { timeout: TX_TIMEOUT_MS, maxWait: 10_000 },
  );
}

/** Rows per tenant table for the company, in TENANT_MODELS order. */
async function countRows(tx: Tx, companyId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const { table, column } of tenantTables()) {
    const rows = await tx.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${table}" WHERE "${column}" = $1::uuid`, companyId);
    counts[table] = rows[0]!.n;
  }
  return counts;
}

interface CompanyState {
  id: string;
  subscription: (RetentionSubscription & { exportUsed: boolean }) | null;
}

async function readCompany(tx: Tx, companyId: string, lock: boolean): Promise<CompanyState | null> {
  const found = lock
    ? await tx.$queryRaw<{ id: string }[]>`SELECT id FROM companies WHERE id = ${companyId}::uuid FOR UPDATE`
    : await tx.$queryRaw<{ id: string }[]>`SELECT id FROM companies WHERE id = ${companyId}::uuid`;
  if (found.length !== 1) return null;
  const subscription = await tx.subscription.findFirst({
    where: { companyId },
    select: { status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelledAt: true, exportUsed: true },
  });
  return { id: companyId, subscription };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A company id as typed, lowercased (JOBS_SKIP_COMPANY_IDS is lowercased too). */
export function parseCompanyId(raw: string): string {
  const id = raw.trim().toLowerCase();
  if (!UUID.test(id)) throw new Error('invalid input: the company id must be a uuid');
  return id;
}

export interface DryRunResult {
  companyId: string;
  verdict: Verdict;
  skip: boolean;
  exportUsed: boolean;
  counts: Record<string, number>;
}

/** The dry run: the verdict and the counts, in a READ ONLY transaction. Throws for an unknown company. */
export async function dryRun(owner: PrismaClient, companyId: string, now: Date, skipIds: readonly string[]): Promise<DryRunResult> {
  return inCompany(owner, companyId, true, async (tx) => {
    const company = await readCompany(tx, companyId, false);
    if (!company) throw new Error(`refusing: no company ${companyId}`);
    return {
      companyId,
      verdict: retentionVerdict(company.subscription, now),
      skip: skipIds.includes(companyId),
      exportUsed: company.subscription?.exportUsed ?? false,
      counts: await countRows(tx, companyId),
    };
  });
}

export function formatDryRun(r: DryRunResult): string {
  const v = r.verdict;
  const verdict = r.skip
    ? 'REFUSED: skip: monitoring tenant (JOBS_SKIP_COMPANY_IDS)'
    : v.eligible
      ? `ELIGIBLE: ${v.rule} since ${v.since.toISOString()} (eligible from ${v.eligibleFrom.toISOString()})`
      : `NOT ELIGIBLE: ${v.reason}`;
  const width = Math.max(...Object.keys(r.counts).map((t) => t.length));
  return [
    `company ${r.companyId}`,
    verdict,
    `export: ${r.exportUsed ? 'used' : 'not used (offer it, then pass --export-offered)'}`,
    'rows per tenant table:',
    ...Object.entries(r.counts).map(([t, n]) => `  ${t.padEnd(width)}  ${n}`),
    'DRY RUN: nothing was changed.',
    COUNSEL,
  ].join('\n');
}

export interface ExecuteFlags {
  exportOffered: boolean;
  billingSaved: boolean;
}

export interface ExecuteResult {
  companyId: string;
  rule: DeletionRule;
  since: Date;
  deletedAt: Date;
  auditId: string;
  counts: Record<string, number>;
}

/**
 * Deletes the company and everything that cascades from it, and writes the COMPANY_DELETED audit row, in one owner
 * transaction. Throws a plain refusal, changing nothing, for a missing flag, a skip-listed or unknown company, or one
 * that is not eligible at `now`.
 */
export async function executeDeletion(owner: PrismaClient, companyId: string, flags: ExecuteFlags, now: Date, skipIds: readonly string[]): Promise<ExecuteResult> {
  if (!flags.billingSaved) {
    throw new Error('refusing: --execute needs --billing-saved (run `tenant:delete billing-export <companyId>` first and keep its output)');
  }
  if (skipIds.includes(companyId)) throw new Error(`refusing: ${companyId} is in JOBS_SKIP_COMPANY_IDS (skip: monitoring tenant)`);
  return inCompany(owner, companyId, false, async (tx) => {
    const company = await readCompany(tx, companyId, true);
    if (!company) throw new Error(`refusing: no company ${companyId}`);
    const verdict = retentionVerdict(company.subscription, now);
    if (!verdict.eligible) throw new Error(`refusing: ${companyId} is not eligible for deletion: ${verdict.reason}`);
    const exportUsed = company.subscription?.exportUsed ?? false;
    if (!exportUsed && !flags.exportOffered) {
      throw new Error('refusing: the company has not used its export; offer it first, then pass --export-offered');
    }
    const counts = await countRows(tx, companyId);

    const deleted = await tx.$executeRaw`DELETE FROM companies WHERE id = ${companyId}::uuid`;
    if (deleted !== 1) throw new Error(`refusing: the delete matched ${deleted} rows, not 1; nothing was changed`);
    const left = Object.entries(await countRows(tx, companyId)).filter(([, n]) => n > 0);
    if (left.length > 0) throw new Error(`refusing: rows survived the cascade (${left.map(([t, n]) => `${t} ${n}`).join(', ')}); nothing was changed`);

    const auditId = randomUUID();
    const [who] = await tx.$queryRaw<{ role: string }[]>`SELECT current_user AS role`;
    const details = {
      via: 'cli',
      dbRole: who!.role,
      rule: verdict.rule,
      since: verdict.since.toISOString(),
      exportUsed,
      exportOffered: flags.exportOffered,
      billingSaved: flags.billingSaved,
      counts,
    };
    const [row] = await tx.$queryRaw<{ at: Date }[]>`
      INSERT INTO platform_audit_logs (id, platform_admin_id, action, company_id, details)
      VALUES (${auditId}::uuid, NULL, ${COMPANY_DELETED}, ${companyId}::uuid, ${JSON.stringify(details)}::jsonb)
      RETURNING at`;
    return { companyId, rule: verdict.rule, since: verdict.since, deletedAt: row!.at, auditId, counts };
  });
}

/** The line the owner copies into the out-of-database deletion register (re-applied after any restore). */
export function registerLine(r: ExecuteResult): string {
  return ['REGISTER', r.deletedAt.toISOString(), r.companyId, r.rule, `since=${r.since.toISOString()}`, `audit=${r.auditId}`].join('\t');
}

/** The company's invoices and payments, every column, for the operator to keep (M16-c). Throws for an unknown company. */
export async function billingExport(owner: PrismaClient, companyId: string, now: Date): Promise<object> {
  return inCompany(owner, companyId, true, async (tx) => {
    const company = await tx.company.findFirst({ where: { id: companyId }, select: { id: true, name: true, country: true, currency: true, createdAt: true } });
    if (!company) throw new Error(`refusing: no company ${companyId}`);
    const invoices = await tx.invoice.findMany({ where: { companyId }, orderBy: { number: 'asc' } });
    const payments = await tx.payment.findMany({ where: { companyId }, orderBy: [{ paidAt: 'asc' }, { id: 'asc' }] });
    return { format: 'raseed-billing-export/1', exportedAt: now.toISOString(), company, invoices, payments };
  });
}

// ---------------------------------------------------------------------------------------------------- the command

export type Command =
  | { kind: 'help' }
  | { kind: 'list' }
  | { kind: 'billing-export'; companyId: string }
  | { kind: 'dry-run'; companyId: string }
  | { kind: 'execute'; companyId: string; flags: ExecuteFlags };

export function parseArgs(argv: string[]): Command {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return { kind: 'help' };
  const [first, ...rest] = argv;
  if (first === 'list') {
    if (rest.length > 0) throw new Error(USAGE);
    return { kind: 'list' };
  }
  if (first === 'billing-export') {
    if (rest.length !== 1) throw new Error(USAGE);
    return { kind: 'billing-export', companyId: parseCompanyId(rest[0]!) };
  }
  if (first === undefined || first.startsWith('-')) throw new Error(USAGE);
  const flags = { execute: false, exportOffered: false, billingSaved: false };
  for (const arg of rest) {
    if (arg === '--execute') flags.execute = true;
    else if (arg === '--export-offered') flags.exportOffered = true;
    else if (arg === '--billing-saved') flags.billingSaved = true;
    else throw new Error(USAGE);
  }
  const companyId = parseCompanyId(first);
  if (!flags.execute) return { kind: 'dry-run', companyId };
  return { kind: 'execute', companyId, flags: { exportOffered: flags.exportOffered, billingSaved: flags.billingSaved } };
}

async function main(): Promise<void> {
  const command = parseArgs(process.argv.slice(2));
  if (command.kind === 'help') {
    console.log(USAGE);
    return;
  }
  const env = getEnv();
  const now = new Date();
  if (command.kind === 'list') {
    const prisma = new PrismaService();
    try {
      await prisma.onModuleInit(); // connects and runs the boot guard
      console.log(formatEligibleList(await listEligible(new PlatformDirectoryService(prisma), now, env.JOBS_SKIP_COMPANY_IDS)));
    } finally {
      await prisma.onModuleDestroy();
    }
    return;
  }
  const owner = ownerClient(env.MIGRATION_DATABASE_URL);
  try {
    if (command.kind === 'billing-export') {
      process.stdout.write(`${JSON.stringify(await billingExport(owner, command.companyId, now), null, 2)}\n`);
    } else if (command.kind === 'dry-run') {
      console.log(formatDryRun(await dryRun(owner, command.companyId, now, env.JOBS_SKIP_COMPANY_IDS)));
    } else {
      const done = await executeDeletion(owner, command.companyId, command.flags, now, env.JOBS_SKIP_COMPANY_IDS);
      const width = Math.max(...Object.keys(done.counts).map((t) => t.length));
      console.log(
        [
          `deleted company ${done.companyId} (${done.rule}, since ${done.since.toISOString()}); rows removed:`,
          ...Object.entries(done.counts).map(([t, n]) => `  ${t.padEnd(width)}  ${n}`),
          'Copy this line into the deletion register (docs/runbooks/tenant-deletion.md):',
          registerLine(done),
        ].join('\n'),
      );
    }
  } finally {
    await owner.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // A refusal or a usage line is a plain Error whose message is written for the operator. Anything else (Prisma, the
    // driver, a bug) goes through safeTrace: its class, code and frames, never a message that may quote a URL.
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
