import { Injectable, Logger } from '@nestjs/common';
import { MovementType, dec } from '@raseed/shared';
import { getErrorReporter } from '../common/errors/error-reporter';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { replay, type ReplayResult, type ValuedMovement } from '../valuation/replay';
import { ledgerKey, toEngine, ValuationService, type LedgerKey, type LedgerRow } from '../valuation/valuation.service';
import type { JobCompanyResult, JobRunner } from './job-runner';

/** A stored decimal as Prisma returns it (a Prisma Decimal), or as a test writes it. */
type Stored = { toString(): string } | string;

/** The stored figures of one live movement the check reads. `LedgerRow` satisfies it. */
export interface ReconcileRow {
  id: string;
  unitCost: Stored | null;
  totalValue: Stored | null;
  sourceUnitCost: Stored | null;
}

/** One `item_balances` row's figures. */
export interface StoredBalance {
  qty: Stored;
  avgCost: Stored;
  value: Stored;
}

/**
 * A transfer line's stored copies of its TRANSFER_OUT's unit cost (D-018): the line's own `unitCost`, and the
 * `sourceUnitCost` of its live TRANSFER_IN. Built only for a line whose TRANSFER_OUT is live (a cancelled line's out is
 * voided, and nothing keeps its copies current any more); `outUnitCost` is that out's REPLAYED unit cost.
 */
export interface TransferLineCopy {
  transferLineId: string;
  lineUnitCost: Stored | null;
  outMovementId: string;
  outUnitCost: Stored;
  /** The line's live TRANSFER_IN; null while in transit, or received at zero. */
  inMovementId: string | null;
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
  | 'transferLine.unitCost';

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
 * `transferLines` may hold lines of other ledgers; only those whose out or in is live HERE are read.
 */
export function compareLedger(
  rows: readonly ReconcileRow[],
  balance: StoredBalance | null,
  replayed: ReplayResult,
  transferLines: readonly TransferLineCopy[],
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
  for (const valued of replayed.movements) {
    const row = byId.get(valued.id);
    if (!row) continue;
    if (!same(row.unitCost, valued.unitCost)) {
      found.push({ field: 'movement.unitCost', movementId: row.id, stored: text(row.unitCost), expected: valued.unitCost.toString() });
    }
    if (!same(row.totalValue, valued.totalValue)) {
      found.push({ field: 'movement.totalValue', movementId: row.id, stored: text(row.totalValue), expected: valued.totalValue.toString() });
    }
  }

  for (const copy of transferLines) {
    const expected = text(copy.outUnitCost)!;
    if (copy.inMovementId !== null && live.has(copy.inMovementId)) {
      const received = byId.get(copy.inMovementId);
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
  return found;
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

/** Mismatch log lines per company per run; past it one line says how many more there were (`findings` stays exact). */
export const LOG_LINE_CAP = 200;
/** Ledgers named in the company's Sentry event. */
export const EVENT_LEDGER_CAP = 10;
/** Items re-checked under their locks per company per run; items past it are reported from the unlocked scan. */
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
  if (findings.length === 0) return { lines: [], event: null };
  const lines = findings.slice(0, LOG_LINE_CAP).map((f) => mismatchLine(companyId, f));
  if (findings.length > LOG_LINE_CAP) {
    lines.push(`reconcile mismatch company=${companyId}: ${findings.length - LOG_LINE_CAP} more not logged (${findings.length} in all)`);
  }
  const byField = new Map<string, number>();
  for (const f of findings) byField.set(f.field, (byField.get(f.field) ?? 0) + 1);
  const ledgers = [...new Set(findings.map((f) => ledgerKey(f)))];
  const named = ledgers.slice(0, EVENT_LEDGER_CAP).join(',') + (ledgers.length > EVENT_LEDGER_CAP ? ` (+${ledgers.length - EVENT_LEDGER_CAP} more)` : '');
  const fields = [...byField].map(([field, n]) => `${field}:${n}`).join(',');
  return {
    lines,
    event: `ledger mismatch company=${companyId} findings=${findings.length} ledgers=${ledgers.length} fields=${fields} first=${named}`,
  };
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
 * one log line, not a finding, checked again next run. Suspect items past the cap are reported from the scan as they
 * are (a cause that drifts that many items at once is not a passing write). The locks last until the company's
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
    const confirmed: Finding[] = scanned.filter((f) => !recheck.has(f.itemId));
    const unconfirmed: string[] = [];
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
        unconfirmed.push(...itemIds);
        continue;
      }
      await db.$executeRaw`RELEASE SAVEPOINT reconcile_recheck`;
      confirmed.push(...(await this.check(chunk)));
    }

    const { requestId } = currentTenant();
    const { lines, event } = summarizeMismatches(companyId, confirmed);
    return {
      findings: confirmed.length,
      afterCommit: () => {
        for (const line of lines) this.logger.warn(line);
        if (unconfirmed.length > 0) {
          this.logger.warn(
            `reconcile unconfirmed company=${companyId} items=${unconfirmed.length}: a ledger lock was busy for ${RECHECK_LOCK_TIMEOUT}; checked again next run`,
          );
        }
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
          select: { projectId: true, itemId: true, qty: true, avgCost: true, value: true },
        })
      ).map((b) => [ledgerKey(b), b]),
    );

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
    // Each line's LIVE out and in (at most one of each: a re-sent or re-received line voids the old row first).
    const liveLink = new Map<string, string>();
    for (const m of links) if (live.has(m.id)) liveLink.set(`${m.transferLineId}:${m.type}`, m.id);
    const copiesByItem = new Map<string, TransferLineCopy[]>();
    for (const line of lines) {
      const outId = liveLink.get(`${line.id}:${MovementType.TRANSFER_OUT}`);
      if (outId === undefined) continue;
      const copy: TransferLineCopy = {
        transferLineId: line.id,
        lineUnitCost: line.unitCost,
        outMovementId: outId,
        outUnitCost: live.get(outId)!.unitCost,
        inMovementId: liveLink.get(`${line.id}:${MovementType.TRANSFER_IN}`) ?? null,
      };
      copiesByItem.set(line.itemId, [...(copiesByItem.get(line.itemId) ?? []), copy]);
    }

    const found: Finding[] = [];
    for (const key of keys) {
      const rows: readonly LedgerRow[] = rowsByKey.get(ledgerKey(key)) ?? [];
      const balance = balances.get(ledgerKey(key)) ?? null;
      for (const mismatch of compareLedger(rows, balance, replays.get(ledgerKey(key))!, copiesByItem.get(key.itemId) ?? [])) {
        found.push({ ...key, ...mismatch });
      }
    }
    return found;
  }
}
