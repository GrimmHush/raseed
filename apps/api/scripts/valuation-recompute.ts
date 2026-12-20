import type { PlatformAuditAction } from '@raseed/shared';
import { z } from 'zod';
import { safeTrace } from '../src/common/errors/safe-error';
import { getEnv } from '../src/config/env';
import { compareCheckpoints, compareMovements, isTrusted, type StoredCheckpoint } from '../src/jobs/ledger-reconcile';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { toEngine, ValuationService, type LedgerRow } from '../src/valuation/valuation.service';
import { logToStderr } from './privacy-user-export';

/**
 * M16 Task 12 (audit-17 B2; audit-17 section 2 step 5): recompute `item_balances` from the movements ledger, from the
 * command line. Dry run by default. Runbook: docs/runbooks/replay-failure.md step 5.
 *
 *   node dist/scripts/valuation-recompute.js --company <companyId> [--item <itemId>]              dry run: the drift, writes nothing
 *   node dist/scripts/valuation-recompute.js --company <companyId> [--item <itemId>] --execute    recompute and write
 *
 * The recompute is the app's own: `ValuationService.recompute` (the read-replay-write that every movement save, void and
 * correction calls; imports and corrections reach it through the same service), never a second copy of the replay. The
 * dry run uses `ValuationService.project`, the same replay with no write, and compares its qty, average cost and value
 * with the stored `item_balances` row (a ledger with movements and no row counts as drift, shown as `none`).
 *
 * M24 final review I1 (D-195): a ledger whose figures agree still counts as drift when its balance is stamped
 * (`isTrusted`, so the next save would resume from its checkpoints) and its stored `ledger_checkpoints` differ from a
 * whole replay of its rows (`staleCheckpoints`, which calls the reconcile job's `compareCheckpoints`). That is what an
 * out-of-band write to `movements` that leaves the final balance unchanged looks like. The report prints it as a
 * drift whose stored and replayed figures are equal, plus a `checkpoints` line; `--execute` rewrites it with the same
 * full recompute as any other drift, which replaces the checkpoints. The CLI builds `ValuationService` with the
 * configured `LEDGER_CHECKPOINT_EVERY`, as the app does.
 *
 * Role: the app role (`DATABASE_URL`), inside `runInTenant(systemTenantContext(companyId))`, exactly as a request writes.
 * It already holds SELECT, INSERT and UPDATE on `item_balances` and column-level UPDATE on `movements.unitCost` and
 * `totalValue` (the replay's writes), so no owner role is needed and RLS keeps the run inside the one company.
 *
 * Locking: one transaction PER ITEM (it bounds how long a lock is held and how much a failure rolls back). `--execute`
 * takes `ValuationService.lockLedgers` for the item's ledgers first, the same `FOR NO KEY UPDATE` on the item row that
 * every movement save takes, so the recompute cannot interleave with a live movement: a save in flight finishes first,
 * and a later save waits. A transfer's cost cascade stays inside the item, so the item lock covers it. The dry run
 * takes no lock: it is a read, and a figure that moves under it is simply the next run's figure.
 *
 * M19 (T5, audit-24 row 30, ruling M19-f, D-181): `--execute` is recorded in the platform trail as VALUATION_RECOMPUTED
 * (null admin id, the company id, `details: { via: 'cli', companyId, itemId, ledgers, changedMovements, stopped }`),
 * through `recordPlatformAuditStrict`, after the run (`recomputeAndRecord`). `ledgers` counts the drifted ledgers it
 * rewrote; `changedMovements` the movements whose stored unit cost or value the run changed, read as a before/after of
 * the item's movements inside each item's transaction (every project of the item, so the transfer cascade, which never
 * leaves the item, is counted). A run that stops part-way after an item committed writes the row for what committed
 * (`stopped: true`) and still fails with the original error. A failed write exits 1 and says the recompute committed
 * without it. The dry run writes no row.
 */

/** The platform audit code this script writes. A constant, so the web's tenant audit-label scanner does not read it. */
const RECOMPUTED: PlatformAuditAction = 'VALUATION_RECOMPUTED';

export const USAGE = [
  'usage: valuation:recompute --company <companyId> [--item <itemId>] [--execute]',
  '  dry run by default: prints each drifted ledger (item id, stored vs replayed quantity / value / average cost) and a total',
  '  a ledger whose figures agree but whose trusted checkpoints differ from a whole replay is drifted too (a "checkpoints" line)',
  '  so is one whose stored movement unit cost or value differs from the replay (a "movements" line)',
  '  --execute  recompute and write the drifted ledgers (one transaction per item, under the item lock); a second run reports 0',
  '             this rewrites item_balances AND the movements\' unit costs and values (and the dependent transfer ledgers) from the replay',
].join('\n');

/** One item's transaction: a 10,000-row ledger replays in about 9.4 s (OPERATIONS.md section 7), and an item has several ledgers. */
const ITEM_TX_TIMEOUT_MS = 300_000;

export interface RecomputeArgs {
  companyId: string;
  itemId: string | null;
  execute: boolean;
}

export function parseArgs(argv: string[]): { kind: 'help' } | { kind: 'run'; args: RecomputeArgs } {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return { kind: 'help' };
  let company: string | null = null;
  let item: string | null = null;
  let execute = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--execute' && !execute) execute = true;
    else if (arg === '--company' && company === null && argv[i + 1] !== undefined) company = argv[++i]!;
    else if (arg === '--item' && item === null && argv[i + 1] !== undefined) item = argv[++i]!;
    else throw new Error(USAGE);
  }
  if (company === null) throw new Error(USAGE);
  const uuid = z.string().uuid();
  const companyId = uuid.safeParse(company.trim());
  if (!companyId.success) throw new Error('invalid input: the company id must be a uuid');
  const itemId = item === null ? null : uuid.safeParse(item.trim());
  if (itemId !== null && !itemId.success) throw new Error('invalid input: the item id must be a uuid');
  return { kind: 'run', args: { companyId: companyId.data.toLowerCase(), itemId: itemId?.data.toLowerCase() ?? null, execute } };
}

interface Figures {
  qty: string;
  value: string;
  avgCost: string;
}

export interface Drift {
  projectId: string;
  itemId: string;
  /** null: the ledger has movements and no `item_balances` row. */
  stored: Figures | null;
  replayed: Figures;
  /**
   * M24 final review I1: set only when the figures agree and the balance's checkpoints are trusted, yet this many
   * checkpoint mismatches (`compareCheckpoints`, the reconcile job's rule) separate the stored checkpoints from a whole
   * replay. Absent for every other drift.
   */
  staleCheckpoints?: number;
  /**
   * M25 T3: set only when above zero: how many stored movements have a `unitCost` or `totalValue` that differs from the
   * replay (the reconcile job's `compareMovements`), even though the figures and checkpoints agree.
   */
  staleMovements?: number;
}

/**
 * M24 final review I1, the drift rule for checkpoints (pure): how many mismatches separate a ledger's stored checkpoints
 * from a whole replay of its rows, by the reconcile job's own comparison (`compareCheckpoints`). The caller applies it
 * only to a ledger whose checkpoints are trusted (`isTrusted`), the only ones a save resumes from. More than 0 makes
 * the ledger drifted, and `--execute` rewrites it by the full path, which stores fresh checkpoints.
 */
export function staleCheckpoints(rows: readonly LedgerRow[], checkpoints: readonly StoredCheckpoint[]): number {
  return compareCheckpoints(toEngine(rows), checkpoints).length;
}

/** M25 T3, the drift rule for movement costs (pure): how many stored rows' `unitCost` or `totalValue` differ from the replay, by `compareMovements`. */
export function staleMovements(rows: readonly LedgerRow[], movements: Parameters<typeof compareMovements>[1]): number {
  return new Set(compareMovements(rows, movements).map((m) => m.movementId)).size;
}

export interface RecomputeReport {
  /** Ledgers (project, item) planned: every one the run would examine. */
  ledgers: number;
  /** M18 (carry O2): ledgers whose item's transaction committed; equals `ledgers` when the run finished. */
  checked: number;
  drifted: Drift[];
  /** Ledgers written; 0 on a dry run. */
  written: number;
  /** M19 (D-181): movements whose stored unit cost or value the run changed (every ledger of the item); 0 on a dry run. */
  changedMovements: number;
}

/** A movement's stored cost pair, as text, for the before/after count. */
type CostPairs = Map<string, string>;
const costPair = (m: { unitCost: unknown; totalValue: unknown }) => `${String(m.unitCost ?? 'null')}|${String(m.totalValue ?? 'null')}`;

/** Recomputes (or, when not `execute`, only measures) one company's ledgers, one item per transaction. */
export async function recomputeCompany(
  prisma: PrismaService,
  valuation: ValuationService,
  args: RecomputeArgs,
  onFailure?: (line: string, partial: RecomputeReport) => void,
): Promise<RecomputeReport> {
  const context = systemTenantContext(args.companyId);
  const keys = await prisma.runInTenant(context, async (db) => {
    const found = await db.company.findFirst({ where: { id: args.companyId }, select: { id: true } });
    if (!found) throw new Error(`refusing: no company ${args.companyId}`);
    const itemFilter = args.itemId === null ? {} : { itemId: args.itemId };
    // A ledger exists by its movements; a balance row with no movements is listed too, so a stale one is zeroed.
    const [moved, balanced] = await Promise.all([
      db.movement.findMany({ where: itemFilter, distinct: ['projectId', 'itemId'], select: { projectId: true, itemId: true } }),
      db.itemBalance.findMany({ where: itemFilter, select: { projectId: true, itemId: true } }),
    ]);
    const all = new Map([...moved, ...balanced].map((k) => [`${k.itemId}:${k.projectId}`, k]));
    return [...all.values()].sort((a, b) => a.itemId.localeCompare(b.itemId) || a.projectId.localeCompare(b.projectId));
  });
  if (args.itemId !== null && keys.length === 0) {
    const item = await prisma.runInTenant(context, (db) => db.item.findFirst({ where: { id: args.itemId! }, select: { id: true } }));
    if (!item) throw new Error(`refusing: no item ${args.itemId} in company ${args.companyId}`);
  }

  const byItem = new Map<string, { projectId: string; itemId: string }[]>();
  for (const key of keys) byItem.set(key.itemId, [...(byItem.get(key.itemId) ?? []), key]);

  const report: RecomputeReport = { ledgers: keys.length, checked: 0, drifted: [], written: 0, changedMovements: 0 };
  for (const [itemId, ledgers] of byItem) {
    const itemDrift: Drift[] = [];
    let itemWritten = 0;
    let itemChanged = 0;
    try {
      await prisma.runInTenant(
        context,
        async (db) => {
          if (args.execute) await valuation.lockLedgers(ledgers);
          // The item's stored cost pairs before its first write (under the item lock), to count what the run changed.
          let before: CostPairs | null = null;
          const pairs = async (): Promise<CostPairs> =>
            new Map((await db.movement.findMany({ where: { itemId }, select: { id: true, unitCost: true, totalValue: true } })).map((m) => [m.id, costPair(m)]));
          for (const { projectId } of ledgers) {
            const stored = await db.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId } } });
            const replayed = await valuation.project(projectId, itemId);
            const same =
              stored !== null &&
              replayed.qty.equals(stored.qty.toString()) &&
              replayed.value.equals(stored.value.toString()) &&
              replayed.avgCost.equals(stored.avgCost.toString());
            // A ledger with no balance row and no live quantity (every movement voided) replays to zero all the same: a row
            // is still missing, so it is drift, and writing it is what every save does.
            // M24 final review I1: figures that agree are not enough when the checkpoints the next save resumes from are
            // stale (an out-of-band write that left the final balance unchanged). Checked only when the figures agree: a
            // ledger whose figures differ is drift already, and its full recompute rewrites the checkpoints too.
            let checkpoints = 0;
            if (same && isTrusted(stored)) {
              const found = await db.ledgerCheckpoint.findMany({
                where: { projectId, itemId },
                select: { movementId: true, rowsFolded: true, qty: true, avgCost: true, pricePendingCount: true },
              });
              checkpoints = staleCheckpoints(
                replayed.rows,
                found.map((c) => ({ ...c, qty: c.qty.toString() })),
              );
            }
            // M25 T3: a stored movement cost that differs from the replay (the reconcile job's rule) is drift on its own;
            // `project` already returns the rows and the replayed movements, so this reads nothing more.
            const movements = staleMovements(replayed.rows, replayed.movements);
            if (same && checkpoints === 0 && movements === 0) continue;
            itemDrift.push({
              projectId,
              itemId,
              stored: stored && { qty: stored.qty.toString(), value: stored.value.toString(), avgCost: stored.avgCost.toString() },
              replayed: { qty: replayed.qty.toString(), value: replayed.value.toString(), avgCost: replayed.avgCost.toString() },
              ...(checkpoints > 0 ? { staleCheckpoints: checkpoints } : {}),
              ...(movements > 0 ? { staleMovements: movements } : {}),
            });
            if (args.execute) {
              before ??= await pairs();
              await valuation.recompute(projectId, itemId, 'FULL');
              itemWritten += 1;
            }
          }
          if (before !== null) {
            const was = before;
            for (const [id, pair] of await pairs()) if (was.get(id) !== pair) itemChanged += 1;
          }
        },
        { timeoutMs: ITEM_TX_TIMEOUT_MS },
      );
      report.drifted.push(...itemDrift);
      report.written += itemWritten;
      report.changedMovements += itemChanged;
      report.checked += ledgers.length;
    } catch (error) {
      // A mid-run failure still tells the operator what was done: items before this one committed (one transaction per
      // item); this item's own transaction rolled back, so its ledgers are not counted.
      onFailure?.(formatPartial(args, report, itemId), report);
      throw error;
    }
  }
  return report;
}

/** The VALUATION_RECOMPUTED row (M19-f, D-181): strict, so a failed write rejects. */
export async function recordRecompute(
  directory: Pick<PlatformDirectoryService, 'recordPlatformAuditStrict'>,
  args: RecomputeArgs,
  report: RecomputeReport,
  stopped: boolean,
): Promise<void> {
  await directory.recordPlatformAuditStrict({
    platformAdminId: null,
    action: RECOMPUTED,
    companyId: args.companyId,
    details: { via: 'cli', companyId: args.companyId, itemId: args.itemId, ledgers: report.written, changedMovements: report.changedMovements, stopped },
  });
}

/**
 * `recomputeCompany`, then, on `--execute` only, the platform row. A run that stops after an item committed records what
 * committed (`stopped: true`) and rethrows the original error (a failed write is reported on `onFailure`, never in its
 * place); a refusal before any item (an unknown company or item) and a stop before any write record nothing. After a
 * completed run a failed write rejects with a plain Error that says the recompute committed.
 */
export async function recomputeAndRecord(
  prisma: PrismaService,
  valuation: ValuationService,
  directory: Pick<PlatformDirectoryService, 'recordPlatformAuditStrict'>,
  args: RecomputeArgs,
  onFailure: (line: string) => void,
): Promise<RecomputeReport> {
  let partial: RecomputeReport | null = null;
  let report: RecomputeReport;
  try {
    report = await recomputeCompany(prisma, valuation, args, (line, r) => {
      partial = r;
      onFailure(line);
    });
  } catch (error) {
    const done = partial as RecomputeReport | null;
    if (args.execute && done !== null && done.written > 0) {
      try {
        await recordRecompute(directory, args, done, true);
      } catch (auditError) {
        onFailure(`the ledgers above were recomputed, but the platform audit row was not written: ${safeTrace(auditError)}`);
      }
    }
    throw error;
  }
  if (args.execute) {
    try {
      await recordRecompute(directory, args, report, false);
    } catch (auditError) {
      throw new Error(`${formatReport(args, report)}\nthe recompute committed, but the platform audit row was not written: ${safeTrace(auditError)}`);
    }
  }
  return report;
}

/**
 * The partial report a failed run prints: what the items before the failing one found and wrote. M18 (carry O2): the
 * STOPPED line comes first and counts only the ledgers whose item committed, of every planned one; the drift and
 * summary lines follow (a dry run's "nothing was changed" among them).
 */
export function formatPartial(args: RecomputeArgs, report: RecomputeReport, itemId: string): string {
  return [
    `STOPPED at item ${itemId}: checked ${report.checked} of ${report.ledgers} ledger(s)`,
    `company ${args.companyId}${args.itemId ? `, item ${args.itemId}` : ''}: item ${itemId} and the items after it were not processed; the figures below cover only the items before it.`,
    ...detailLines(args, report),
  ].join('\n');
}

export function formatReport(args: RecomputeArgs, report: RecomputeReport): string {
  return [`company ${args.companyId}${args.itemId ? `, item ${args.itemId}` : ''}: ${report.ledgers} ledger(s) checked`, ...detailLines(args, report)].join('\n');
}

/** The drift lines and the summary line, shared by the full and the partial report. */
function detailLines(args: RecomputeArgs, report: RecomputeReport): string[] {
  const lines: string[] = [];
  for (const d of report.drifted) {
    const s = d.stored;
    lines.push(
      `drift item ${d.itemId} project ${d.projectId}`,
      `  stored   qty ${s?.qty ?? 'none'}  value ${s?.value ?? 'none'}  avg ${s?.avgCost ?? 'none'}`,
      `  replayed qty ${d.replayed.qty}  value ${d.replayed.value}  avg ${d.replayed.avgCost}`,
    );
    if (d.staleCheckpoints !== undefined) {
      lines.push(`  checkpoints ${d.staleCheckpoints} mismatch(es) with a whole replay: the next save would resume from a stale checkpoint`);
    }
    if (d.staleMovements !== undefined) {
      lines.push(`  movements ${d.staleMovements} stored cost(s) differ from a whole replay: --execute rewrites them`);
    }
  }
  lines.push(
    args.execute
      ? `recomputed ${report.written} ledger(s) of ${report.drifted.length} drifted (item_balances, movement unit costs and values, and dependent transfer ledgers rewritten)`
      : `${report.drifted.length} ledger(s) drifted. DRY RUN: nothing was changed. Add --execute to recompute.`,
  );
  return lines;
}

async function main(): Promise<void> {
  const command = parseArgs(process.argv.slice(2));
  if (command.kind === 'help') {
    console.log(USAGE);
    return;
  }
  logToStderr();
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    // M24 final review minor 5: the configured checkpoint spacing, as the Nest provider (ValuationModule) reads it, so a
    // recompute stores checkpoints where the app's own saves would.
    const valuation = new ValuationService(prisma, getEnv().LEDGER_CHECKPOINT_EVERY);
    const report = await recomputeAndRecord(prisma, valuation, new PlatformDirectoryService(prisma), command.args, (line) => console.error(line));
    console.log(formatReport(command.args, report));
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
