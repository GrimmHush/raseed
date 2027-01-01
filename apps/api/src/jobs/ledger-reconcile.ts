import { Injectable, Logger } from '@nestjs/common';
import { MovementType, dec } from '@raseed/shared';
import { getErrorReporter } from '../common/errors/error-reporter';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { WHOLE_LEDGER, ZERO_STATE, replay, replayFrom, type LedgerMovement, type ReplayResult, type ValuedMovement } from '../valuation/replay';
import { ledgerKey, toEngine, ValuationService, type LedgerKey, type LedgerRow } from '../valuation/valuation.service';
import { summarizeFindings } from './finding-summary';
import type { JobCompanyResult, JobRunner } from './job-runner';

/** A stored decimal as Prisma returns it (a Prisma Decimal), or as a test writes it. */
type Stored = { toString(): string } | string;

/**
 * One movement as the check reads it: the engine's fields (so the check can replay the rows for their checkpoint states,
 * M24) plus the stored figures it compares. `toEngine(row)` with the row's `unitCost` and `totalValue` builds it.
 */
export interface ReconcileRow extends LedgerMovement {
  unitCost: Stored | null;
  totalValue: Stored | null;
}

/** One `ledger_checkpoints` row's figures (M24, D-195). */
export interface StoredCheckpoint {
  movementId: string;
  rowsFolded: number;
  qty: string;
  avgCost: string;
  pricePendingCount: number;
}

/** One `item_balances` row's figures. */
export interface StoredBalance {
  qty: Stored;
  avgCost: Stored;
  value: Stored;
}

/**
 * A transfer line's stored copies of its TRANSFER_OUT's unit cost (D-018): the line's own `unitCost`, and the
 * `sourceUnitCost` of each of its live TRANSFER_INs. Built only for a line whose TRANSFER_OUT is live (a cancelled line's out is
 * voided, and nothing keeps its copies current any more); `outUnitCost` is that out's REPLAYED unit cost.
 */
export interface TransferLineCopy {
  transferLineId: string;
  lineUnitCost: Stored | null;
  outMovementId: string;
  outUnitCost: Stored;
  /** The line's live TRANSFER_INs: none while in transit or received at zero, one more for each later receipt (D-239). */
  inMovementIds: readonly string[];
}

export type LedgerField =
  | 'balance.missing'
  | 'balance.orphan'
  | 'balance.qty'
  | 'balance.avgCost'
  | 'balance.value'
  | 'movement.unitCost'
  | 'movement.totalValue'
  | 'movement.sourceUnitCost'
  | 'transferLine.unitCost'
  | 'checkpoint.qty'
  | 'checkpoint.avgCost'
  | 'checkpoint.pricePendingCount'
  | 'checkpoint.rowsFolded'
  | 'checkpoint.orphan';

export interface LedgerMismatch {
  field: LedgerField;
  movementId?: string;
  transferLineId?: string;
  /** What is stored (null: nothing is). */
  stored: string | null;
  /** What the replay says it should be (null: nothing should be). */
  expected: string | null;
}

const text = (v: Stored | null): string | null => (v === null ? null : v.toString());
/** Numeric equality: 820 and 820.0000 agree. A null stored figure never equals a number. */
const same = (stored: Stored | null, expected: Stored): boolean => stored !== null && dec(stored.toString()).equals(dec(expected.toString()));

/**
 * Compares one (projectId, itemId) ledger's stored figures with its replay (checklist 11, C7, D-122). Pure: reads
 * nothing, writes nothing, never repairs.
 *
 * - The balance row: missing while the ledger has movements, an orphan with none, or `qty`/`avgCost`/`value` unequal.
 * - Each LIVE row's `unitCost` and `totalValue`: exactly the rows `replayed.movements` holds. A voided row and a
 *   cancelled VOID pair are not valued by the replay, so their stored costs are history and are not compared, as
 *   `ValuationService.recomputeOne` never rewrites them either.
 * - D-018's copies: a live TRANSFER_IN of this ledger carries its line's TRANSFER_OUT cost in `sourceUnitCost`, and a
 *   live TRANSFER_OUT of this ledger owns its line's `unitCost` (checked here, so a line is reported once).
 *
 * - The ledger's stored checkpoints (M24, D-195), only when `checkpoints.trusted` (`isTrusted`: the balance's
 *   `checkpointStamp` equals its `updatedAt`, the only state in which the write path reads them), by
 *   `compareCheckpoints`.
 *
 * `transferLines` may hold lines of other ledgers; only those whose out or in is live HERE are read.
 */
export function compareLedger(
  rows: readonly ReconcileRow[],
  balance: StoredBalance | null,
  replayed: ReplayResult,
  transferLines: readonly TransferLineCopy[],
  checkpoints: { trusted: boolean; rows: readonly StoredCheckpoint[] },
): LedgerMismatch[] {
  const found: LedgerMismatch[] = [];
  if (rows.length === 0) {
    if (balance !== null) found.push({ field: 'balance.orphan', stored: text(balance.qty), expected: null });
    return found;
  }

  if (balance === null) {
    found.push({ field: 'balance.missing', stored: null, expected: replayed.qty.toString() });
  } else {
    const figures = [
      ['balance.qty', balance.qty, replayed.qty],
      ['balance.avgCost', balance.avgCost, replayed.avgCost],
      ['balance.value', balance.value, replayed.value],
    ] as const;
    for (const [field, stored, expected] of figures) {
      if (!same(stored, expected)) found.push({ field, stored: text(stored), expected: expected.toString() });
    }
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  const live = new Map<string, ValuedMovement>(replayed.movements.map((m) => [m.id, m]));
  found.push(...compareMovements(rows, replayed.movements));

  for (const copy of transferLines) {
    const expected = text(copy.outUnitCost)!;
    for (const inMovementId of copy.inMovementIds) {
      const received = live.has(inMovementId) ? byId.get(inMovementId) : undefined;
      if (received && !same(received.sourceUnitCost, copy.outUnitCost)) {
        found.push({ field: 'movement.sourceUnitCost', movementId: received.id, stored: text(received.sourceUnitCost), expected });
      }
    }
    if (live.has(copy.outMovementId) && !same(copy.lineUnitCost, copy.outUnitCost)) {
      found.push({
        field: 'transferLine.unitCost',
        transferLineId: copy.transferLineId,
        movementId: copy.outMovementId,
        stored: text(copy.lineUnitCost),
        expected,
      });
    }
  }

  if (checkpoints.trusted) found.push(...compareCheckpoints(rows, checkpoints.rows));
  return found;
}

/**
 * The movement-cost branch of `compareLedger`, on its own so `valuation:recompute` can apply the same rule. Pure. Each
 * replayed (live) movement against its stored row: a `movement.unitCost` or `movement.totalValue` finding where they
 * differ by numeric equality. A stored row the replay does not value (voided, cancelled VOID) is not compared.
 */
export function compareMovements(
  rows: readonly Pick<ReconcileRow, 'id' | 'unitCost' | 'totalValue'>[],
  movements: readonly ValuedMovement[],
): LedgerMismatch[] {
  const found: LedgerMismatch[] = [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const valued of movements) {
    const row = byId.get(valued.id);
    if (!row) continue;
    if (!same(row.unitCost, valued.unitCost)) {
      found.push({ field: 'movement.unitCost', movementId: row.id, stored: text(row.unitCost), expected: valued.unitCost.toString() });
    }
    if (!same(row.totalValue, valued.totalValue)) {
      found.push({ field: 'movement.totalValue', movementId: row.id, stored: text(row.totalValue), expected: valued.totalValue.toString() });
    }
  }
  return found;
}

/**
 * The checkpoint branch of `compareLedger` (M24, D-195), on its own so `valuation:recompute` can apply the same rule
 * (M24 final review I1). Pure. Compares each stored checkpoint of one ledger with the state a fresh replay of `rows`
 * (the ledger's rows in engine form, ledger order) reaches just after that movement: `qty`, `avgCost`,
 * `pricePendingCount` and `rowsFolded`. A checkpoint at a movement that does not contribute (a voided row, a cancelled
 * VOID) is `checkpoint.orphan`. A missing checkpoint is not a finding: the write path only ever resumes from one that
 * exists. The caller decides whether the checkpoints are trusted (`isTrusted`); this function does not.
 */
export function compareCheckpoints(rows: readonly LedgerMovement[], checkpoints: readonly StoredCheckpoint[]): LedgerMismatch[] {
  if (checkpoints.length === 0) return [];
  const found: LedgerMismatch[] = [];
  // A state after every contributing row, so any checkpoint position the write path could have stored has one.
  const states = new Map(replayFrom(ZERO_STATE, rows, { ...WHOLE_LEDGER, checkpointEvery: 1 }).checkpoints.map((c) => [c.id, c.state]));
  for (const cp of checkpoints) {
    const state = states.get(cp.movementId);
    if (state === undefined) {
      found.push({ field: 'checkpoint.orphan', movementId: cp.movementId, stored: cp.qty, expected: null });
      continue;
    }
    const figures = [
      ['checkpoint.qty', cp.qty, state.qty.toString()],
      ['checkpoint.avgCost', cp.avgCost, state.avgCost.toFixed()],
      ['checkpoint.pricePendingCount', String(cp.pricePendingCount), String(state.pricePendingCount)],
      ['checkpoint.rowsFolded', String(cp.rowsFolded), String(state.rowsFolded)],
    ] as const;
    for (const [field, stored, expected] of figures) {
      if (!same(stored, expected)) found.push({ field, movementId: cp.movementId, stored, expected });
    }
  }
  return found;
}

/**
 * Whether a ledger's stored checkpoints are trusted (M24, D-195): its balance row exists and its `checkpointStamp`
 * equals its `updatedAt` to the millisecond, exactly as `ValuationService.readSegments` trusts them. Any other writer of
 * the row (Prisma's `@updatedAt`, a hand-written UPDATE) moves `updatedAt` alone, and the checkpoints stop being read.
 */
export function isTrusted(balance: { updatedAt: Date; checkpointStamp: Date | null } | null): boolean {
  return balance?.checkpointStamp instanceof Date && balance.updatedAt instanceof Date && balance.checkpointStamp.getTime() === balance.updatedAt.getTime();
}

/**
 * The ONE Sentry event of a company's run with confirmed mismatches (C7, controller ruling on fix round 1): counts by
 * field and the first EVENT_LEDGER_CAP ledgers, ids only, never a name or an amount. One per company per run, so a
 * systemic cause (every live row drifting at once) costs one event per company, not one per row.
 */
export class LedgerMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerMismatchError';
  }
}

/** A mismatch and the ledger it is in. */
export type LedgerFinding = LedgerMismatch & LedgerKey;
type Finding = LedgerFinding;

/** Mismatch log lines per company per run, and ledgers named in its Sentry event: the shared caps (finding-summary.ts). */
export { LOG_LINE_CAP, EVENT_ITEM_CAP as EVENT_LEDGER_CAP } from './finding-summary';
/**
 * Items re-checked under their locks per company per run. Suspect items past it are UNCONFIRMED (FR-M4, M16): counted
 * in one log line, never a finding, so they alone cannot fail the reconcile heartbeat.
 */
export const RECHECK_ITEM_CAP = 50;
/** How long the re-check waits for one batch of item locks before leaving those items for the next run. */
export const RECHECK_LOCK_TIMEOUT = '3s';

const mismatchLine = (companyId: string, f: Finding): string =>
  `reconcile mismatch company=${companyId} project=${f.projectId} item=${f.itemId} field=${f.field}` +
  (f.movementId ? ` movement=${f.movementId}` : '') +
  (f.transferLineId ? ` transferLine=${f.transferLineId}` : '');

/**
 * What a company's confirmed mismatches become (pure): at most LOG_LINE_CAP log lines, plus one line counting the rest,
 * and the message of the one Sentry event (null when there is nothing to report).
 */
export function summarizeMismatches(companyId: string, findings: readonly Finding[]): { lines: string[]; event: string | null } {
  return summarizeFindings(findings, {
    line: (f) => mismatchLine(companyId, f),
    more: (notLogged, total) => `reconcile mismatch company=${companyId}: ${notLogged} more not logged (${total} in all)`,
    countBy: (f) => f.field,
    item: (f) => ledgerKey(f),
    event: ({ findings: n, items, counts, first }) => `ledger mismatch company=${companyId} findings=${n} ledgers=${items} fields=${counts} first=${first}`,
  });
}

/**
 * The UNCONFIRMED lines of a company's run (pure; never a finding, never a Sentry event): one for the items whose
 * re-check lock was busy past RECHECK_LOCK_TIMEOUT, one for the suspect items past RECHECK_ITEM_CAP (FR-M4, M16),
 * each a count. No line for a count of zero.
 */
export function unconfirmedLines(companyId: string, unconfirmed: { busy: number; pastCap: number }): string[] {
  const lines: string[] = [];
  if (unconfirmed.busy > 0) {
    lines.push(`reconcile unconfirmed company=${companyId} items=${unconfirmed.busy}: a ledger lock was busy for ${RECHECK_LOCK_TIMEOUT}; checked again next run`);
  }
  if (unconfirmed.pastCap > 0) {
    lines.push(
      `reconcile unconfirmed company=${companyId} items=${unconfirmed.pastCap}: suspect items past the re-check cap of ${RECHECK_ITEM_CAP}; not counted until a run re-checks them`,
    );
  }
  return lines;
}

/** Postgres 55P03 (lock_not_available: `lock_timeout` expired), as Prisma reports a failed raw query. */
function isLockTimeout(error: unknown): boolean {
  const meta = (error as { meta?: { code?: unknown } } | null)?.meta;
  if (meta?.code === '55P03') return true;
  const message = error instanceof Error ? error.message : '';
  return /55P03|lock timeout/i.test(message);
}

/** Ledgers per `readLedgers` call, rounded up to a whole item: one company's movements are never all in memory at once. */
const KEYS_PER_READ = 500;

/**
 * Splits the keys (sorted by item) into reads of about KEYS_PER_READ, never splitting an item: a transfer never leaves
 * its item, so every copy a ledger is compared with is replayed in the same read.
 */
function byItem(keys: readonly LedgerKey[]): LedgerKey[][] {
  const chunks: LedgerKey[][] = [];
  let chunk: LedgerKey[] = [];
  for (const [i, key] of keys.entries()) {
    chunk.push(key);
    const itemEnds = keys[i + 1]?.itemId !== key.itemId;
    if (itemEnds && chunk.length >= KEYS_PER_READ) {
      chunks.push(chunk);
      chunk = [];
    }
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}

/**
 * `ledger-reconcile` (checklist 11, O2, C7, D-122): replays every ledger of the company with the engine the write path
 * uses (`ValuationService.readLedgers`, `toEngine`, `replay`; never `recompute`, which writes) and compares the stored
 * figures. Alerts only, never a fix (C7).
 *
 * The scan takes no lock, so a write committing between two of its reads could look like drift. Items with a finding
 * are therefore checked again, under their ledger locks (`ValuationService.lockItems`, the item rows every writer
 * takes), which no write can interleave with; only what that second read still finds is reported. Bounded (fix round
 * 1): at most RECHECK_ITEM_CAP items, in whole-item batches, each lock wait capped by `lock_timeout`
 * (RECHECK_LOCK_TIMEOUT) inside a savepoint. A batch whose lock is busy (a long import commit, say) is UNCONFIRMED:
 * one log line, not a finding, checked again next run. Suspect items past the cap are UNCONFIRMED too (FR-M4, M16):
 * a count in one log line, not findings, so a big import landing between two scans cannot fail the heartbeat on its
 * own; the first RECHECK_ITEM_CAP suspects (by item id) still are checked, so a real drift that wide is still
 * reported from them. The locks last until the company's
 * transaction ends, right after; the log lines and the one Sentry event are sent from `afterCommit`, once they are
 * released.
 */
@Injectable()
export class LedgerReconcileJob implements JobRunner {
  readonly name = 'ledger-reconcile' as const;
  private readonly logger = new Logger('LedgerReconcile');

  constructor(
    private readonly prisma: PrismaService,
    private readonly valuation: ValuationService,
  ) {}

  async runCompany(companyId: string): Promise<JobCompanyResult> {
    const keys = await this.ledgerKeys(companyId);
    const scanned: Finding[] = [];
    for (const chunk of byItem(keys)) scanned.push(...(await this.check(chunk)));
    if (scanned.length === 0) return { findings: 0 };

    const suspects = [...new Set(scanned.map((f) => f.itemId))].sort();
    const recheck = new Set(suspects.slice(0, RECHECK_ITEM_CAP));
    const pastCap = suspects.length - recheck.size;
    const confirmed: Finding[] = [];
    const busy: string[] = [];
    const db = this.prisma.db;
    // SET LOCAL lock_timeout: transaction-local, like the statement_timeout runInTenant sets.
    await db.$executeRaw`SELECT set_config('lock_timeout', ${RECHECK_LOCK_TIMEOUT}, true)`;
    for (const chunk of byItem(keys.filter((key) => recheck.has(key.itemId)))) {
      const itemIds = [...new Set(chunk.map((key) => key.itemId))];
      // A failed statement aborts the transaction; the savepoint is what lets a lock timeout be survived.
      await db.$executeRaw`SAVEPOINT reconcile_recheck`;
      try {
        await this.valuation.lockItems(itemIds);
      } catch (err) {
        if (!isLockTimeout(err)) throw err;
        await db.$executeRaw`ROLLBACK TO SAVEPOINT reconcile_recheck`;
        busy.push(...itemIds);
        continue;
      }
      await db.$executeRaw`RELEASE SAVEPOINT reconcile_recheck`;
      confirmed.push(...(await this.check(chunk)));
    }

    const { requestId } = currentTenant();
    const { lines, event } = summarizeMismatches(companyId, confirmed);
    const notes = unconfirmedLines(companyId, { busy: busy.length, pastCap });
    return {
      findings: confirmed.length,
      afterCommit: () => {
        for (const line of lines) this.logger.warn(line);
        for (const line of notes) this.logger.warn(line);
        if (event) getErrorReporter().report(new LedgerMismatchError(event), { companyId, ...(requestId ? { requestId } : {}) });
      },
    };
  }

  /** Every ledger the company has: the distinct (projectId, itemId) of its movements UNION its balance rows, by item. */
  private async ledgerKeys(companyId: string): Promise<LedgerKey[]> {
    // $queryRaw is not rewritten by the tenancy extension: the company is stated (RLS applies as well).
    return this.prisma.db.$queryRaw<LedgerKey[]>`
      SELECT "projectId"::text AS "projectId", "itemId"::text AS "itemId" FROM "movements" WHERE "companyId" = ${companyId}::uuid
      UNION
      SELECT "projectId"::text, "itemId"::text FROM "item_balances" WHERE "companyId" = ${companyId}::uuid
      ORDER BY "itemId", "projectId"`;
  }

  /** Reads, replays and compares these ledgers (whole items only). Writes nothing. */
  private async check(keys: readonly LedgerKey[]): Promise<Finding[]> {
    if (keys.length === 0) return [];
    const db = this.prisma.db;
    const itemIds = [...new Set(keys.map((key) => key.itemId))];
    const rowsByKey = await this.valuation.readLedgers(keys);
    const balances = new Map(
      (
        await db.itemBalance.findMany({
          where: { itemId: { in: itemIds } },
          select: { projectId: true, itemId: true, qty: true, avgCost: true, value: true, updatedAt: true, checkpointStamp: true },
        })
      ).map((b) => [ledgerKey(b), b]),
    );

    // The stored checkpoints of the same ledgers (M24): compared, never repaired.
    const checkpointsByKey = new Map<string, StoredCheckpoint[]>();
    for (const c of await db.ledgerCheckpoint.findMany({
      where: { itemId: { in: itemIds } },
      select: { projectId: true, itemId: true, movementId: true, rowsFolded: true, qty: true, avgCost: true, pricePendingCount: true },
    })) {
      const k = ledgerKey(c);
      const stored: StoredCheckpoint = {
        movementId: c.movementId,
        rowsFolded: c.rowsFolded,
        qty: c.qty.toString(),
        avgCost: c.avgCost,
        pricePendingCount: c.pricePendingCount,
      };
      checkpointsByKey.set(k, [...(checkpointsByKey.get(k) ?? []), stored]);
    }

    const replays = new Map<string, ReplayResult>();
    const live = new Map<string, ValuedMovement>();
    for (const key of keys) {
      const result = replay(toEngine(rowsByKey.get(ledgerKey(key)) ?? []));
      replays.set(ledgerKey(key), result);
      for (const m of result.movements) live.set(m.id, m);
    }

    const lines = await db.transferLine.findMany({ where: { itemId: { in: itemIds } }, select: { id: true, itemId: true, unitCost: true } });
    const links =
      lines.length === 0
        ? []
        : await db.movement.findMany({
            where: { transferLineId: { in: lines.map((l) => l.id) }, type: { in: [MovementType.TRANSFER_OUT, MovementType.TRANSFER_IN] } },
            select: { id: true, type: true, transferLineId: true },
          });
    // Each line's LIVE out (at most one) and ins (one for each receipt, D-239).
    const liveOut = new Map<string, string>();
    const liveIns = new Map<string, string[]>();
    for (const m of links) {
      if (!live.has(m.id)) continue;
      const lineId = m.transferLineId!;
      if (m.type === MovementType.TRANSFER_OUT) liveOut.set(lineId, m.id);
      else liveIns.set(lineId, [...(liveIns.get(lineId) ?? []), m.id]);
    }
    const copiesByItem = new Map<string, TransferLineCopy[]>();
    for (const line of lines) {
      const outId = liveOut.get(line.id);
      if (outId === undefined) continue;
      const copy: TransferLineCopy = {
        transferLineId: line.id,
        lineUnitCost: line.unitCost,
        outMovementId: outId,
        outUnitCost: live.get(outId)!.unitCost,
        inMovementIds: liveIns.get(line.id) ?? [],
      };
      copiesByItem.set(line.itemId, [...(copiesByItem.get(line.itemId) ?? []), copy]);
    }

    const found: Finding[] = [];
    for (const key of keys) {
      const stored: readonly LedgerRow[] = rowsByKey.get(ledgerKey(key)) ?? [];
      const rows: ReconcileRow[] = toEngine(stored).map((m, i) => ({ ...m, unitCost: stored[i]!.unitCost, totalValue: stored[i]!.totalValue }));
      const balance = balances.get(ledgerKey(key)) ?? null;
      const checkpoints = { trusted: isTrusted(balance), rows: checkpointsByKey.get(ledgerKey(key)) ?? [] };
      for (const mismatch of compareLedger(rows, balance, replays.get(ledgerKey(key))!, copiesByItem.get(key.itemId) ?? [], checkpoints)) {
        found.push({ ...key, ...mismatch });
      }
    }
    return found;
  }
}
