import { userInfo } from 'node:os';
import { PlanId, type PlanIdValue, type PlatformAuditAction } from '@raseed/shared';
import { raisesPrice, sortPriceRows, type PlanPrices } from '../src/billing/pricing';
import { PlatformDirectoryService, type DirectoryPlanPrice } from '../src/platform/platform-directory.service';
import { safeTrace } from '../src/common/errors/safe-error';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * M15 Task 2 (O3, O5, C15, D-117): the plan price list from the command line. Run with production database access
 * (docs/runbooks/plan-prices.md):
 *
 *   pnpm --filter @raseed/api billing:set-price list
 *   pnpm --filter @raseed/api billing:set-price set --plan BASIC --from 2027-02-01 --monthly-kes 11000 --annual-kes 110000
 *
 * `set` appends one `plan_prices` row effective at 00:00 Africa/Nairobi of `--from`; a field left out copies the row
 * in effect at that date. It REFUSES a date before today, an increase (any KES amount above the row in effect) dated
 * less than 30 calendar days ahead (O4/O5), an annual price that is not 10 x monthly without `--allow-non-10x`, a
 * second row for a plan and date, and ANY new row for a plan while a future-dated row for it exists (to reschedule,
 * cancel the pending row by owner SQL first). The role can insert but never update or delete (P-e). The per-company
 * notice (a rise reaches an existing customer only 30 days after its notice email was SENT) is enforced at read time
 * by `resolvePrice`, not here: the platform role cannot see notices. One `PLAN_PRICE_SCHEDULED` platform audit row
 * is written with a null admin id (no admin acted) and `details.via = 'cli'`. Everything goes through
 * PlatformDirectoryService, built by hand because tsx emits no decorator metadata (as in platform-admin.ts).
 */

/** The platform audit code this script writes. A constant, so the web's tenant audit-label scanner does not read it. */
const PLAN_PRICE_SCHEDULED: PlatformAuditAction = 'PLAN_PRICE_SCHEDULED';

const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000; // Africa/Nairobi is UTC+3 all year, no DST.
const DAY_MS = 24 * 60 * 60 * 1000;

export interface SetPriceDeps {
  directory: PlatformDirectoryService;
  /** Who ran it, for `createdBy` (`cli:<operator>`). */
  operator: string;
}

export interface SetPriceArgs {
  plan: PlanIdValue;
  /** `YYYY-MM-DD`, a Nairobi calendar day. */
  from: string;
  monthlyKes?: number;
  annualKes?: number;
  seatKes?: number;
  projectKes?: number;
  monthlyUsd?: number;
  annualUsd?: number;
  seatUsd?: number;
  projectUsd?: number;
  allowNon10x: boolean;
}

const USAGE =
  'usage: billing:set-price list | set --plan <BASIC|PROFESSIONAL|ENTERPRISE> --from YYYY-MM-DD [--monthly-kes N] [--annual-kes N] [--seat-kes N] [--project-kes N] [--monthly-usd N] [--annual-usd N] [--seat-usd N] [--project-usd N] [--allow-non-10x] [--by <operator>]';

const AMOUNT_FLAGS = {
  '--monthly-kes': 'monthlyKes',
  '--annual-kes': 'annualKes',
  '--seat-kes': 'seatKes',
  '--project-kes': 'projectKes',
  '--monthly-usd': 'monthlyUsd',
  '--annual-usd': 'annualUsd',
  '--seat-usd': 'seatUsd',
  '--project-usd': 'projectUsd',
} as const;

/** `set`'s flags (the words after `set`), `--flag value` or `--flag=value`. Throws the usage line on anything else. */
export function parseSetArgs(argv: string[]): SetPriceArgs & { by?: string } {
  const out: Partial<SetPriceArgs> & { by?: string } = { allowNon10x: false };
  for (let i = 0; i < argv.length; i++) {
    const m = /^(--[a-z0-9-]+)(?:=(.*))?$/.exec(argv[i]!);
    if (!m) throw new Error(USAGE);
    const flag = m[1]!;
    if (flag === '--allow-non-10x' && m[2] === undefined) {
      out.allowNon10x = true;
      continue;
    }
    const value = m[2] ?? argv[++i];
    if (value === undefined) throw new Error(USAGE);
    if (flag === '--plan') {
      if (!(Object.values(PlanId) as string[]).includes(value)) throw new Error(`invalid input: --plan must be one of ${Object.values(PlanId).join(', ')}`);
      out.plan = value as PlanIdValue;
    } else if (flag === '--from') {
      out.from = value;
    } else if (flag === '--by') {
      out.by = value;
    } else if (flag in AMOUNT_FLAGS) {
      if (!/^\d{1,9}$/.test(value)) throw new Error(`invalid input: ${flag} must be a whole number of at least 0`);
      out[AMOUNT_FLAGS[flag as keyof typeof AMOUNT_FLAGS]] = Number(value);
    } else {
      throw new Error(USAGE);
    }
  }
  if (!out.plan || !out.from) throw new Error(USAGE);
  return out as SetPriceArgs & { by?: string };
}

/** `YYYY-MM-DD` as 00:00 Africa/Nairobi, an instant. Throws for anything that is not a real calendar day. */
export function nairobiMidnight(date: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const utc = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : Number.NaN;
  if (!m || Number.isNaN(utc) || new Date(utc).toISOString().slice(0, 10) !== date) throw new Error('invalid input: --from must be a real date, YYYY-MM-DD');
  return new Date(utc - NAIROBI_OFFSET_MS);
}

/** The Nairobi calendar day of an instant, as the instant of that day's midnight. */
function nairobiDayStart(at: Date): number {
  return Math.floor((at.getTime() + NAIROBI_OFFSET_MS) / DAY_MS) * DAY_MS - NAIROBI_OFFSET_MS;
}

function amounts(row: DirectoryPlanPrice): PlanPrices {
  return row;
}

/** Appends one price row after every check; throws a plain message, changing nothing, when one fails. */
export async function setPlanPrice(args: SetPriceArgs, deps: SetPriceDeps, now: Date = new Date()): Promise<DirectoryPlanPrice> {
  const effectiveFrom = nairobiMidnight(args.from);
  const today = nairobiDayStart(now);
  if (effectiveFrom.getTime() < today) throw new Error(`refusing ${args.from}: that date is in the past (today is ${new Date(today + NAIROBI_OFFSET_MS).toISOString().slice(0, 10)} in Nairobi)`);

  const planRows = sortPriceRows((await deps.directory.listPlanPrices()).filter((r) => r.planId === args.plan));
  if (planRows.some((r) => r.effectiveFrom.getTime() === effectiveFrom.getTime())) {
    throw new Error(`refusing: ${args.plan} already has a price row at ${effectiveFrom.toISOString()}`);
  }
  const pending = planRows.filter((r) => r.effectiveFrom.getTime() > now.getTime());
  if (pending.length > 0) {
    throw new Error(
      `refusing: ${args.plan} already scheduled a price row from ${pending[0]!.effectiveFrom.toISOString()}. Wait until it takes effect, or cancel it by owner SQL (docs/runbooks/plan-prices.md), then run this again`,
    );
  }
  const base = [...planRows].reverse().find((r) => r.effectiveFrom.getTime() <= effectiveFrom.getTime());
  if (!base) throw new Error(`refusing: ${args.plan} has no price row in effect at ${effectiveFrom.toISOString()} to copy`);

  const row = {
    planId: args.plan,
    effectiveFrom,
    monthlyPriceKes: args.monthlyKes ?? base.monthlyPriceKes,
    annualPriceKes: args.annualKes ?? base.annualPriceKes,
    extraSeatPriceKes: args.seatKes ?? base.extraSeatPriceKes,
    extraProjectPriceKes: args.projectKes ?? base.extraProjectPriceKes,
    monthlyPriceUsd: args.monthlyUsd ?? base.monthlyPriceUsd,
    annualPriceUsd: args.annualUsd ?? base.annualPriceUsd,
    extraSeatPriceUsd: args.seatUsd ?? base.extraSeatPriceUsd,
    extraProjectPriceUsd: args.projectUsd ?? base.extraProjectPriceUsd,
    createdBy: `cli:${deps.operator}`.slice(0, 100),
  };
  const PRICE_KEYS = ['monthlyPriceKes', 'annualPriceKes', 'extraSeatPriceKes', 'extraProjectPriceKes', 'monthlyPriceUsd', 'annualPriceUsd', 'extraSeatPriceUsd', 'extraProjectPriceUsd'] as const;
  if (PRICE_KEYS.every((key) => row[key] === base[key])) throw new Error(`refusing: no price differs from the row in effect at ${args.from}`);
  if (!args.allowNon10x && row.annualPriceKes !== 10 * row.monthlyPriceKes) {
    throw new Error(`refusing: annual ${row.annualPriceKes} is not 10 x monthly ${row.monthlyPriceKes} (pass --allow-non-10x to set it anyway)`);
  }
  // The notice rule's date check. Judged against the row in effect at --from; the per-company slide is the resolver's.
  if (raisesPrice(row, amounts(base)) && effectiveFrom.getTime() < today + 30 * DAY_MS) {
    throw new Error(`refusing ${args.from}: an increase needs at least 30 days' notice, so it cannot take effect before ${new Date(today + 30 * DAY_MS + NAIROBI_OFFSET_MS).toISOString().slice(0, 10)}`);
  }

  const { created } = await deps.directory.insertPlanPrice(row);
  if (!created) throw new Error(`refusing: ${args.plan} already has a price row at ${effectiveFrom.toISOString()}`);
  await deps.directory.recordPlatformAudit({
    platformAdminId: null,
    action: PLAN_PRICE_SCHEDULED,
    details: { via: 'cli', ...row, effectiveFrom: effectiveFrom.toISOString() },
  });
  return { ...row, id: '', createdAt: now };
}

/** Every price row, without ids or timestamps of creation: plan, from, the amounts and who added it. */
export async function listPlanPrices(deps: Pick<SetPriceDeps, 'directory'>): Promise<Omit<DirectoryPlanPrice, 'id' | 'createdAt'>[]> {
  const all = await deps.directory.listPlanPrices();
  return all.map(({ id: _id, createdAt: _createdAt, ...row }) => row);
}

/** The `list` table: a header and one line per row, oldest first within a plan. */
export function formatPriceList(prices: Omit<DirectoryPlanPrice, 'id' | 'createdAt'>[]): string {
  const header = ['plan', 'from', 'monthlyKes', 'annualKes', 'seatKes', 'projectKes', 'monthlyUsd', 'annualUsd', 'seatUsd', 'projectUsd', 'createdBy'];
  const rows = prices.map((p) => [
    p.planId,
    p.effectiveFrom.toISOString(),
    ...[p.monthlyPriceKes, p.annualPriceKes, p.extraSeatPriceKes, p.extraProjectPriceKes, p.monthlyPriceUsd, p.annualPriceUsd, p.extraSeatPriceUsd, p.extraProjectPriceUsd].map(String),
    p.createdBy,
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i]!)).join('  ').trimEnd();
  return [line(header), ...rows.map(line)].join('\n');
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== 'list' && command !== 'set') throw new Error(USAGE);
  if (command === 'list' && rest.length > 0) throw new Error(USAGE);
  const args = command === 'set' ? parseSetArgs(rest) : null;
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const directory = new PlatformDirectoryService(prisma);
    if (!args) {
      console.log(formatPriceList(await listPlanPrices({ directory })));
      return;
    }
    const operator = args.by ?? userInfo().username;
    const row = await setPlanPrice(args, { directory, operator }, new Date());
    console.log(`price row added: ${row.planId} from ${row.effectiveFrom.toISOString()} (monthly ${row.monthlyPriceKes}, annual ${row.annualPriceKes}, seat ${row.extraSeatPriceKes}, project ${row.extraProjectPriceKes} KES) by cli:${operator}`);
  } finally {
    await prisma.onModuleDestroy();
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
