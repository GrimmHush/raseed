import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal, ERROR_CODES, MovementType, TransferStatus, dec, type MovementDirectionValue } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { compareMovements, type MovementOrderKey } from './movement-order';
import {
  WHOLE_LEDGER,
  ZERO_STATE,
  replay,
  replayFrom,
  type LedgerMovement,
  type LedgerState,
  type ReplayContext,
  type ReplayResult,
  type StateAt,
  type ValuedMovement,
} from './replay';

/** The injection token of the checkpoint interval (M24, D-195); `ValuationModule` provides it from the environment. */
export const LEDGER_CHECKPOINT_EVERY = Symbol('LEDGER_CHECKPOINT_EVERY');
/** The interval when none is injected (a CLI or a unit test that builds the service by hand); env.ts's default too. */
export const DEFAULT_CHECKPOINT_EVERY = 256;

/** What Decimal(18,2) and Decimal(18,3) hold: a figure must be below these in magnitude. */
const MAX_VALUE = dec('1e16');
const MAX_QTY = dec('1e15');

/**
 * D-236: refuses a ledger whose figures the columns cannot hold, before any is written. Postgres would fail the write
 * with an overflow, a 500 that stops an offline phone's queue. Every write path values through here, so one check covers them.
 */
export function assertStorable(key: LedgerKey, result: Pick<ReplayResult, 'movements' | 'qty' | 'value'>): void {
  const fits =
    result.qty.abs().lessThan(MAX_QTY) &&
    result.value.abs().lessThan(MAX_VALUE) &&
    result.movements.every((m) => m.totalValue.abs().lessThan(MAX_VALUE));
  if (!fits) throw new DomainException(ERROR_CODES.VALUE_TOO_LARGE, HttpStatus.UNPROCESSABLE_ENTITY, { ...key });
}

/** Everything `replay` reads, and nothing else; the engine takes no database types. */
const LEDGER_SELECT = {
  id: true,
  type: true,
  direction: true,
  qty: true,
  unitPrice: true,
  pricePending: true,
  sourceUnitCost: true,
  voided: true,
  voidsMovementId: true,
  sourceMovementId: true,
  occurredAt: true,
  createdAt: true,
  unitCost: true,
  totalValue: true,
} satisfies Prisma.MovementSelect;

export type LedgerRow = Prisma.MovementGetPayload<{ select: typeof LEDGER_SELECT }>;

/**
 * A row of `movements m` that counts towards its ledger's quantity: the SQL twin of `contributes` (replay.ts) over a whole
 * ledger. A voided row is out by its flag, and the VOID that reversed it is out with it: the two cancel, and every write
 * path sets the flag and writes the VOID in one transaction. `positionsAt` is checked against `project` in
 * stock-counts.e2e-spec.ts.
 */
const LIVE_MOVEMENT = Prisma.sql`(NOT m."voided" AND m."type" <> 'VOID')`;

/** One ledger's quantity at a moment (`positionsAt`). */
export interface LedgerPosition {
  /** Everything that had happened by then. */
  qty: Decimal;
  /** The latest date among what `qty` counts, which a fast phone clock may put after the moment; null when it is empty. */
  last: Date | null;
  /** The whole ledger, as it is now. */
  now: Decimal;
  /** A row (a void included) was entered after that moment, whatever its date. */
  enteredSince: boolean;
}

/** `adjustmentValues`: the planned row's id, a date after every other row's entry, and the ledgers read at once. */
const PLANNED_ID = 'planned';
const LAST_INSTANT = new Date(8.64e15);
const VALUED_PER_READ = 200;

/** One (projectId, itemId) ledger. */
export interface LedgerKey {
  projectId: string;
  itemId: string;
}

/** The map key every multi-ledger method uses: `${projectId}:${itemId}`. */
export function ledgerKey({ projectId, itemId }: LedgerKey): string {
  // One ledger, one key, whatever letter case its ids came in.
  return `${projectId}:${itemId}`.toLowerCase();
}

/** The inverse of `ledgerKey`. UUIDs contain no colon, so the first one is the separator. */
export function parseLedgerKey(key: string): LedgerKey {
  const separator = key.indexOf(':');
  return { projectId: key.slice(0, separator), itemId: key.slice(separator + 1) };
}

/** Each key once, first occurrence first: a request may name the same ledger twice. */
function distinct(keys: readonly LedgerKey[]): LedgerKey[] {
  const seen = new Map<string, LedgerKey>();
  for (const key of keys) if (!seen.has(ledgerKey(key))) seen.set(ledgerKey(key), key);
  return [...seen.values()];
}

/** A TRANSFER_OUT whose replayed unit cost differs from what was stored, with the new cost. */
export interface ChangedTransferOut {
  id: string;
  unitCost: Decimal;
}

/** One movement's new valuation pair, as the batched write sends it: decimals as strings. */
export interface ValuationWrite {
  id: string;
  unitCost: string;
  totalValue: string;
}

/**
 * Pure: the rows whose stored pair differs from `valued`, and the TRANSFER_OUTs whose unit cost moved (today's rules).
 *
 * Only rows whose stored pair differs are written. Appending a movement leaves every earlier row unchanged, so the
 * common case writes one row instead of the whole ledger, which is what keeps section 13's 500ms movement save
 * reachable once an item has thousands of movements. A late price entry or a back-dated movement still rewrites
 * everything from its own position onward.
 *
 * Only a moved UNIT cost is reported for a TRANSFER_OUT: the copies D-018 keeps hold the unit cost, not the total.
 */
export function diffValuations(
  stored: readonly LedgerRow[],
  valued: readonly ValuedMovement[],
): { writes: ValuationWrite[]; changedTransferOuts: ChangedTransferOut[] } {
  const byId = new Map(stored.map((row) => [row.id, row]));
  const writes: ValuationWrite[] = [];
  const changedTransferOuts: ChangedTransferOut[] = [];
  for (const v of valued) {
    const before = byId.get(v.id);
    if (
      before &&
      before.unitCost !== null &&
      before.totalValue !== null &&
      v.unitCost.equals(before.unitCost.toString()) &&
      v.totalValue.equals(before.totalValue.toString())
    ) {
      continue;
    }
    writes.push({ id: v.id, unitCost: v.unitCost.toString(), totalValue: v.totalValue.toString() });
    if (
      before?.type === MovementType.TRANSFER_OUT &&
      (before.unitCost === null || !v.unitCost.equals(before.unitCost.toString()))
    ) {
      changedTransferOuts.push({ id: v.id, unitCost: v.unitCost });
    }
  }
  return { writes, changedTransferOuts };
}

/** A replay plus the ledger rows it was computed from, in ledger order. */
export type ProjectedLedger = ReplayResult & { rows: readonly LedgerRow[] };

/**
 * Where a write's recompute may resume (M24, D-195): from the rows it inserted or whose valuation inputs it changed
 * (a price, a void flag, a TRANSFER_IN's source cost), or from the ledger's start.
 */
export type ReplayStart = { readonly movementIds: readonly string[] } | 'FULL';

/** A position bound: "position < bound". */
export type LedgerBound =
  | { kind: 'START' } // nothing is before it
  | { kind: 'BEFORE_DATE'; date: Date } // occurredAt < date
  | { kind: 'BEFORE_ROW'; key: MovementOrderKey } // (occurredAt, createdAt, id) < key
  | { kind: 'AFTER_ROW'; key: MovementOrderKey } // (occurredAt, createdAt, id) <= key
  | { kind: 'END' }; // everything is before it

export interface SegmentRequest {
  /** The replay resumes from the latest trusted checkpoint whose position is before this bound. */
  stateAt: LedgerBound;
  /** Rows not before `stateAt` to include, the first ones in ledger order; null = all of them. */
  rowsAfter: number | null;
  /** Only rows before this bound. */
  until: LedgerBound;
  /**
   * The checkpoint must also be before this bound; absent: `stateAt` alone decides. A reader that must restart a
   * segment before a return's issue without moving where its tail ends (the item card, M24 Task 6) sets this instead
   * of `stateAt`.
   */
  checkpointBefore?: LedgerBound;
}

/** A ledger row with what the rows outside its segment say about it, worked out over the whole ledger. */
export interface SegmentRow extends LedgerRow {
  /** A live VOID of the same ledger reverses this row, wherever that VOID sorts. */
  reversed: boolean;
  /** This row is a VOID whose target is a row of the same ledger, wherever that target sorts. */
  voidOfLedgerRow: boolean;
}

export interface LedgerSegment {
  /** The checkpoint the segment resumes from; null: the segment starts at the ledger's first row. */
  from: (MovementOrderKey & { state: LedgerState }) | null;
  /** After `from`, before `until`, in ledger order. */
  rows: SegmentRow[];
  /** How many of `rows` are before `stateAt`. */
  tailLength: number;
  /** The earliest position of a same-ledger row that a RETURN_FROM_SITE in `rows` names and that is at or before `from`. */
  returnSourceBefore: MovementOrderKey | null;
}

/**
 * The context `replayFrom` needs for a segment's rows: the VOID pairs that cross the segment's edge, as `readSegments`
 * worked them out over the whole ledger (Task 3's obligation: never over the window alone).
 */
export function segmentContext(rows: readonly SegmentRow[], checkpointEvery: number | null): ReplayContext {
  return {
    reversed: new Set(rows.filter((row) => row.reversed).map((row) => row.id)),
    voidsOfLedgerRows: new Set(rows.filter((row) => row.voidOfLedgerRow).map((row) => row.id)),
    checkpointEvery,
  };
}

/** The three SQL columns a ledger position is made of, in order. */
interface PositionColumns {
  occurredAt: Prisma.Sql;
  createdAt: Prisma.Sql;
  id: Prisma.Sql;
}

const MOVEMENT_POSITION: PositionColumns = {
  occurredAt: Prisma.sql`m."occurredAt"`,
  createdAt: Prisma.sql`m."createdAt"`,
  id: Prisma.sql`m."id"`,
};

const CHECKPOINT_POSITION: PositionColumns = {
  occurredAt: Prisma.sql`c."occurredAt"`,
  createdAt: Prisma.sql`c."movementCreatedAt"`,
  id: Prisma.sql`c."movementId"`,
};

/** A ledger position as SQL literals. Timestamps cross as ISO strings cast to `timestamp(3)`, as `replaceCheckpoints` writes them. */
function positionOf(key: MovementOrderKey): Prisma.Sql {
  return Prisma.sql`(${key.occurredAt.toISOString()}::timestamp(3), ${key.createdAt.toISOString()}::timestamp(3), ${key.id}::uuid)`;
}

/** "The position in `cols` is before `bound`", as one SQL predicate: the only place a bound becomes SQL. */
function before(bound: LedgerBound, cols: PositionColumns): Prisma.Sql {
  const position = Prisma.sql`(${cols.occurredAt}, ${cols.createdAt}, ${cols.id})`;
  switch (bound.kind) {
    case 'START':
      return Prisma.sql`FALSE`;
    case 'END':
      return Prisma.sql`TRUE`;
    case 'BEFORE_DATE':
      return Prisma.sql`${cols.occurredAt} < ${bound.date.toISOString()}::timestamp(3)`;
    case 'BEFORE_ROW':
      return Prisma.sql`${position} < ${positionOf(bound.key)}`;
    case 'AFTER_ROW':
      return Prisma.sql`${position} <= ${positionOf(bound.key)}`;
  }
}

/** One row of `readSegments`' statement: a segment row, the checkpoint it resumes from, or its return source. */
interface SegmentSqlRow {
  req: number;
  kind: 'row' | 'from' | 'returnSource';
  id: string;
  occurredAt: Date;
  createdAt: Date;
  type: string | null;
  direction: string | null;
  qty: Prisma.Decimal | null;
  unitPrice: Prisma.Decimal | null;
  pricePending: boolean | null;
  sourceUnitCost: Prisma.Decimal | null;
  voided: boolean | null;
  voidsMovementId: string | null;
  sourceMovementId: string | null;
  unitCost: Prisma.Decimal | null;
  totalValue: Prisma.Decimal | null;
  reversed: boolean | null;
  voidOfLedgerRow: boolean | null;
  inTail: boolean | null;
  rowsFolded: number | null;
  checkpointAvgCost: string | null;
  pricePendingCount: number | null;
}

/**
 * Persists what the pure engine computes (HANDOVER section 7.3).
 *
 * Every method must run inside the request transaction: the ledger write lock is held
 * until that transaction commits, which is the only thing that makes read-replay-write
 * safe under concurrency.
 *
 * D-195 (replacing D-012): HANDOVER section 7.3 is restored. A write replays one (projectId,
 * itemId) ledger from the latest trusted checkpoint before its earliest affected row, not the
 * whole ledger. The fold is the same one (`replayFrom`), resumed from a stored state, so there
 * is still one engine. The whole ledger is replayed only in ruling 5's four cases: no usable
 * checkpoint (none before that row, the balance not stamped, or the write's rows not in the
 * ledger), `valuation:recompute` ('FULL'), `ledger-reconcile` (a read-only replay of its own),
 * and the refusal path (a resumed window that reads a negative position, so
 * `assertNoNewNegatives` judges the whole ledger, D-016 and D-037). The report samples and the
 * perf seed also pass 'FULL'.
 */
@Injectable()
export class ValuationService {
  /** Contributing rows between two stored ledger checkpoints (M24, D-195). */
  private readonly checkpointEvery: number;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(LEDGER_CHECKPOINT_EVERY) checkpointEvery?: number,
  ) {
    const every = checkpointEvery ?? DEFAULT_CHECKPOINT_EVERY;
    // The engine does not guard it: 0 would divide by zero and a fraction would never checkpoint.
    if (!Number.isInteger(every) || every < 1) throw new Error(`checkpointEvery must be a positive integer, got ${every}`);
    this.checkpointEvery = every;
  }

  /**
   * Takes the ledger write lock for one (projectId, itemId) and returns the quantity
   * available AFTER the lock is held.
   *
   * It locks the ITEM row, not the `item_balances` row the ledger's valuation lives in,
   * for three reasons:
   *
   *  - It exists before the first movement. An `item_balances` row does not, so two
   *    concurrent first movements would both find nothing to lock and both proceed --
   *    and the fallback for that case (locking the company row, then re-reading) is a
   *    second code path that has to be right as well.
   *  - It is the same row for every write to the ledger: inbound, outbound and a late
   *    price entry all take it, so read-replay-write never interleaves. That matters for
   *    inbound too, not just the over-issue race: two concurrent receipts each replay a
   *    ledger that cannot see the other's uncommitted row, and the later upsert would
   *    overwrite the balance with numbers computed from half the ledger.
   *  - `FOR NO KEY UPDATE` conflicts with itself (so movement writers serialise) and with
   *    the `FOR UPDATE` that Task 8's item-code change takes (so a code change waits for
   *    in-flight movements, and vice versa), while NOT conflicting with the `FOR KEY SHARE`
   *    that every foreign-key insert referencing this item takes. `FOR UPDATE` here would
   *    block those inserts for no gain, exactly as Task 5 reasoned for the company row.
   *    It also blocks `UPDATE items SET active = false`, so an `active` flag read after
   *    this lock cannot go stale before the movement is inserted.
   *
   * The lock itself lives in the private `takeLock`, which `recompute` also calls, so holding
   * it is an invariant of every write rather than a rule each caller has to remember.
   */
  async lockLedger(projectId: string, itemId: string): Promise<Decimal> {
    const available = await this.lockLedgers([{ projectId, itemId }]);
    return available.get(ledgerKey({ projectId, itemId }))!;
  }

  /**
   * `lockLedger` for every ledger a request writes, returning each one's available quantity
   * keyed by `ledgerKey`.
   *
   * The locks are taken once per distinct ITEM, in ascending `itemId` order, whatever order the
   * caller names them in. The lock is the item row, so it already covers that item's ledger in
   * every project (a transfer's two sides are one lock); and one global order is what stops two
   * requests that touch the same items from each holding the lock the other is waiting for. A
   * caller that sorted for itself would be one forgotten sort away from a deadlock, so the
   * method sorts, in lower case: an id in capitals would sort before the others, and is the same row.
   *
   * Every balance is read after the LAST lock, never between them: until then a concurrent
   * writer on a later item can still change what an earlier read returned for it.
   */
  async lockLedgers(keys: readonly LedgerKey[]): Promise<Map<string, Decimal>> {
    const ledgers = distinct(keys);
    const itemIds = [...new Set(ledgers.map((key) => key.itemId.toLowerCase()))].sort();
    for (const itemId of itemIds) await this.takeLock(itemId);

    const available = new Map<string, Decimal>();
    for (const key of ledgers) {
      available.set(ledgerKey(key), await this.availableQty(key.projectId, key.itemId));
    }
    return available;
  }

  /**
   * The ledger lock alone, for a reader that only needs writers held off while it reads (the ledger reconciliation's
   * re-check, D-122): the same `FOR NO KEY UPDATE` on the same item rows `lockLedgers` takes, in ONE statement and
   * without its balance reads. Rows are locked in ascending id order (the lock is taken above the sort), the order
   * `lockLedgers` uses, so the two cannot deadlock each other. Returns the ids locked; an id that is not one of this
   * company's items is simply absent (RLS and the explicit company both apply).
   */
  async lockItems(itemIds: readonly string[]): Promise<string[]> {
    if (itemIds.length === 0) return [];
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT "id"::text AS id FROM "items"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ANY(${[...itemIds]}::uuid[])
      ORDER BY "id"
      FOR NO KEY UPDATE`;
    return rows.map((row) => row.id);
  }

  /**
   * The quantity on hand in one ledger, as its `item_balances` row records it.
   *
   * Precondition: the caller holds that item's ledger lock (`lockLedgers`), taken earlier in
   * this transaction. Read without it, the number can be changed by a concurrent writer before
   * anything decided on it commits. `MovementsService.insertMovement` is the reason this is
   * public: when its caller does not pass the quantity `lockLedgers` already returned, it reads
   * it here under the lock its caller took, and must not take locks itself (a multi-ledger
   * caller locks every item once, in order, before its first insert).
   *
   * It is the balance as of the last `recompute`, so a request that has inserted rows into this
   * ledger and not yet recomputed it sees the balance from before those rows.
   */
  async availableQty(projectId: string, itemId: string): Promise<Decimal> {
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<{ qty: string }[]>`
      SELECT "qty"::text AS qty FROM "item_balances"
      WHERE "companyId" = ${companyId}::uuid
        AND "projectId" = ${projectId}::uuid
        AND "itemId" = ${itemId}::uuid`;
    // No balance row means no stock yet, which is a quantity of zero, not an error:
    // the first movement of an item is the ordinary case.
    return dec(rows[0]?.qty ?? 0);
  }

  /**
   * The quantity on hand in every ledger of `projectIds`, in ONE read of `item_balances` (D-045,
   * Ruling T2-a): the figure `availableQty` reads, for a reader of thousands of ledgers at once (the
   * offline reference snapshot), where one call per ledger would be thousands of round trips.
   * Read-only; takes no lock.
   *
   * Every write path that adds or voids a movement recomputes its ledger in the same transaction
   * (`recompute` or `assertNoNewNegatives`, both through `recomputeOne`'s upsert), so a ledger with
   * any movement has a row. A ledger with no row has never moved, and holds zero.
   *
   * One table, no join, on purpose. Joined to `items` in SQL, under the statistics a freshly seeded
   * company has, the planner probed the company's items once per balance row (1.4 s for 10,000
   * ledgers x 2,000 items, measured). A caller that wants only some items filters the result.
   */
  async ledgerQuantities(projectIds: readonly string[]): Promise<{ projectId: string; itemId: string; qty: Decimal }[]> {
    if (projectIds.length === 0) return [];
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<{ projectId: string; itemId: string; qty: string }[]>`
      SELECT b."projectId"::text AS "projectId", b."itemId"::text AS "itemId", b."qty"::text AS qty
      FROM "item_balances" b
      WHERE b."companyId" = ${companyId}::uuid
        AND b."projectId" = ANY(${[...projectIds]}::uuid[])
      ORDER BY b."projectId", b."itemId"`;
    return rows.map((r) => ({ projectId: r.projectId, itemId: r.itemId, qty: dec(r.qty) }));
  }

  /**
   * D-243: what each item's ledger held at its own moment `at`, from the movements themselves, in ONE statement. Takes no
   * lock: a caller that writes on the answer holds the items' locks (`lockItems`, `lockLedgers`).
   *
   * A row counts when it is dated at or before `at`, or was already entered by then: a phone whose clock runs a few
   * minutes ahead dates what it records after the count that followed it. A correction stands where the row it replaces
   * stood: it counts when that one was entered by then and the correction moved it to no later date. An item with no
   * movement reads zero.
   */
  async positionsAt(projectId: string, points: readonly { itemId: string; at: Date }[]): Promise<Map<string, LedgerPosition>> {
    if (points.length === 0) return new Map();
    const { companyId } = currentTenant();
    const itemIds = points.map((p) => p.itemId);
    const moments = points.map((p) => p.at.toISOString());
    const signed = Prisma.sql`CASE WHEN m."direction" = 'IN' THEN m."qty" ELSE -m."qty" END`;
    // The rows `m` replaces, back to the first; asked only of a correction dated and entered after the moment.
    const replacesEntered = Prisma.sql`m."replacesMovementId" IS NOT NULL AND EXISTS (
      WITH RECURSIVE "replaced" AS (
        SELECT o."projectId", o."itemId", o."occurredAt", o."createdAt", o."replacesMovementId"
        FROM "movements" o WHERE o."companyId" = ${companyId}::uuid AND o."id" = m."replacesMovementId"
        UNION ALL
        SELECT o."projectId", o."itemId", o."occurredAt", o."createdAt", o."replacesMovementId"
        FROM "replaced" r JOIN "movements" o ON o."companyId" = ${companyId}::uuid AND o."id" = r."replacesMovementId")
      SELECT 1 FROM "replaced" r
      WHERE r."createdAt" <= p.at AND r."occurredAt" >= m."occurredAt" AND r."projectId" = m."projectId" AND r."itemId" = m."itemId")`;
    const counts = Prisma.sql`${LIVE_MOVEMENT} AND (m."occurredAt" <= p.at OR m."createdAt" <= p.at OR (${replacesEntered}))`;
    const rows = await this.prisma.db.$queryRaw<{ itemId: string; qty: string; last: Date | null; now: string; enteredSince: boolean }[]>`
      SELECT p."itemId"::text AS "itemId",
        COALESCE(SUM(${signed}) FILTER (WHERE ${counts}), 0)::text AS qty,
        MAX(m."occurredAt") FILTER (WHERE ${counts}) AS last,
        COALESCE(SUM(${signed}) FILTER (WHERE ${LIVE_MOVEMENT}), 0)::text AS now,
        COALESCE(bool_or(m."createdAt" > p.at), false) AS "enteredSince"
      FROM unnest(${itemIds}::uuid[], ${moments}::timestamp(3)[]) AS p("itemId", at)
      LEFT JOIN "movements" m
        ON m."companyId" = ${companyId}::uuid AND m."projectId" = ${projectId}::uuid AND m."itemId" = p."itemId"
      GROUP BY p."itemId"`;
    return new Map(rows.map((r) => [r.itemId, { qty: dec(r.qty), last: r.last, now: dec(r.now), enteredSince: r.enteredSince }]));
  }

  /**
   * D-243: what each adjustment would be worth, by the engine that values it once it is written: the ledger replayed with
   * the adjustment in its place, after everything of the same date. One per item. Read-only; takes no lock, so a caller
   * that writes on the answer holds the items' locks.
   */
  async adjustmentValues(
    projectId: string,
    adjustments: readonly { itemId: string; direction: MovementDirectionValue; qty: Decimal; occurredAt: Date }[],
  ): Promise<Map<string, Decimal>> {
    const values = new Map<string, Decimal>();
    for (let i = 0; i < adjustments.length; i += VALUED_PER_READ) {
      const chunk = adjustments.slice(i, i + VALUED_PER_READ);
      const ledgers = await this.readLedgers(chunk.map(({ itemId }) => ({ projectId, itemId })));
      for (const { itemId, direction, qty, occurredAt } of chunk) {
        const planned: LedgerMovement = {
          id: PLANNED_ID,
          type: MovementType.ADJUSTMENT,
          direction,
          qty: qty.toString(),
          unitPrice: null,
          pricePending: false,
          sourceUnitCost: null,
          voided: false,
          voidsMovementId: null,
          sourceMovementId: null,
          occurredAt,
          createdAt: LAST_INSTANT,
        };
        const { movements } = replay([...toEngine(ledgers.get(ledgerKey({ projectId, itemId }))!), planned]);
        values.set(itemId, movements.find((m) => m.id === PLANNED_ID)!.totalValue);
      }
    }
    return values;
  }

  /**
   * Replays the ledger WITHOUT writing anything.
   *
   * Separate from `recompute` so a read path cannot accidentally write:
   * after Task 3's `REVOKE UPDATE ON "movements"` a GET that called `recompute` would fail
   * at the database, and the distinction has to be visible at the call site rather than
   * remembered.
   */
  async project(projectId: string, itemId: string): Promise<ProjectedLedger> {
    const rows = await this.readLedger(projectId, itemId);
    // The rows come back with the result because the engine omits voided rows and cancelled
    // VOID pairs from `movements`: a reader that must show them needs the
    // very rows that were replayed, not a second read that a concurrent commit could skew.
    return { ...replay(toEngine(rows)), rows };
  }

  /**
   * Recomputes every ledger a request wrote and refuses the request (INSUFFICIENT_STOCK) if any
   * now reads negative at a position it did not read negative at before the request (D-016).
   * The FINAL state of the request is what is judged, not each write in turn: a correction that
   * voids a row and inserts its replacement is refused only if the two together leave a new
   * negative behind.
   *
   * The "before" verdict is reconstructed, not snapshotted, and only when it is needed:
   *
   *  - A ledger that reads no negative position after the write cannot have gained one, so it
   *    passes on the recompute alone. That is the healthy save, outbound included: one read and
   *    one replay, which is all M1 paid. The recompute resumes from the latest checkpoint before the
   *    earliest row the request inserted or voided (D-195). Rows before that row keep their running
   *    balance, so a replayed window with no negative position adds none.
   *  - A resumed window that does read a negative position is replayed again from the ledger's start
   *    ('FULL'), and everything below is judged on that whole replay and its rows: a negative before
   *    the window may be one the request did not add, and the window alone cannot tell.
   *  - Otherwise the pre-request ledger is rebuilt in memory from the SAME rows the recompute
   *    read -- the rows in `insertedIds` dropped, the rows in `voidedIds` read as not voided --
   *    and replayed. That is exact because the caller holds the item lock (`lockLedgers`) for the
   *    whole request, so the request's own inserts and void-flag flips are the only changes this
   *    ledger has seen since it was locked; the other writable columns (prices, computed costs)
   *    never move a quantity, so they cannot change a negative position.
   *
   * D-037: positions are identified by movement id, so a correction's replacement R always reads as
   * an added position when its target T sat inside a stretch that was already negative. `replaces`
   * pairs each replacement with its target, and an added position at R is forgiven when T is in the
   * SAME ledger, the before-replay's running balance at R's own sort position (after every live
   * before-row ordered ahead of R; 0 if none) was already negative, and R's running balance after
   * the request is greater than or equal to it. R is judged where it lands, not where T stood: its
   * `occurredAt` comes from the body and its `createdAt` is now. Every other added position is still
   * refused, including rows after R that were not negative before. A target in another ledger (a
   * correction onto a different item) forgives nothing.
   *
   * All three arrays are required, and a caller with nothing to report passes `[]`. A void path that
   * forgot its `voidedIds` would rebuild a "before" that already had the void applied, and could
   * pass a request that created a negative -- so the omission has to be a visible `[]` at the call
   * site, never a defaulted parameter. Only a correction passes a non-empty `replaces`.
   *
   * Throws for the first ledger, in `keys` order, with an added position. Throwing rolls the
   * whole request back, recomputed valuations included. The details carry every negative
   * position, not only the added ones: `addedAt` is why the request was refused, `negativeAt` is
   * what the reader has to fix.
   */
  async assertNoNewNegatives(delta: {
    keys: readonly LedgerKey[];
    insertedIds: readonly string[];
    voidedIds: readonly string[];
    replaces: readonly { replacementId: string; targetId: string }[];
  }): Promise<void> {
    const inserted = new Set(delta.insertedIds);
    const voided = new Set(delta.voidedIds);
    const targetOf = new Map(delta.replaces.map((r) => [r.replacementId, r.targetId]));
    const keys = distinct(delta.keys);
    const touched = [...delta.insertedIds, ...delta.voidedIds];
    // Each ledger is told only its own rows (as import-undo does), so a request over many ledgers (an import, a transfer)
    // does not send every id to every ledger's earliest-row lookup. The lookup ignores ids of other ledgers, so the
    // window each ledger resumes from is the same either way. One ledger needs no lookup.
    const idsOf = keys.length > 1 ? await this.idsByLedger(touched) : null;
    for (const { projectId, itemId } of keys) {
      const movementIds = idsOf === null ? touched : (idsOf.get(ledgerKey({ projectId, itemId })) ?? []);
      const first = await this.recomputeLedger(projectId, itemId, { movementIds });
      if (first.result.negativeAt.length === 0) continue;
      // The refusal path judges the whole ledger. A recompute that already replayed it whole is reused, not repeated.
      const { result, rows } = first.whole ? first : await this.recomputeLedger(projectId, itemId, 'FULL');
      if (result.negativeAt.length === 0) continue;

      const beforeRows = rows
        .filter((row) => !inserted.has(row.id))
        .map((row) => (voided.has(row.id) ? { ...row, voided: false } : row));
      const before = replay(toEngine(beforeRows));
      const known = new Set(before.negativeAt);
      const rowById = new Map(rows.map((row) => [row.id, row]));
      const balanceAfter = new Map(result.movements.map((m) => [m.id, m.balanceQty]));
      // D-037 (ruling T5-c): R takes over the position it lands at when its target is in this
      // ledger, the balance there was already negative before the request, and R leaves it no lower.
      const takesOver = (id: string): boolean => {
        const targetId = targetOf.get(id);
        if (targetId === undefined || !rowById.has(targetId)) return false;
        const replacement = rowById.get(id)!;
        // The before-balance at R's own sort position: after the last live before-row ordered
        // ahead of R (`before.movements` is in replay order and holds only contributing rows).
        let atR = dec(0);
        for (const m of before.movements) {
          if (compareMovements(rowById.get(m.id)!, replacement) >= 0) break;
          atR = m.balanceQty;
        }
        // `id` comes from `result.negativeAt`, so the after-replay always holds it.
        return atR.lessThan(0) && balanceAfter.get(id)!.greaterThanOrEqualTo(atR);
      };
      const addedAt = result.negativeAt.filter((id) => !known.has(id) && !takesOver(id));
      if (addedAt.length > 0) {
        throw DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, {
          projectId,
          itemId,
          negativeAt: result.negativeAt,
          addedAt,
        });
      }
    }
  }

  /**
   * Replays the (projectId, itemId) ledger and writes the result: every changed movement's
   * `unitCost` and `totalValue`, the ledger's checkpoints, and the `ItemBalance` row. A write
   * path only.
   *
   * `from` is required, so every caller states where the replay may resume (D-195). A caller
   * passes the ids of the rows it inserted or whose valuation inputs it changed; the replay then
   * resumes from the latest trusted checkpoint before the earliest of them, and the returned
   * `movements` and `negativeAt` cover only the replayed rows (the balance figures are the whole
   * ledger's). 'FULL' replays from the ledger's start.
   *
   * Takes the ledger lock itself rather than documenting that the caller should hold one.
   * This is a read-replay-write of shared state, so running it unlocked loses a concurrent
   * writer's numbers -- and a precondition that only a comment enforces is one a later caller
   * will miss (this service is exported for the item card to consume as well). Re-acquiring a
   * row lock the transaction already holds is a no-op in Postgres, so the write path pays one
   * round trip and the invariant stops depending on anyone remembering it.
   *
   * The caller must still inspect the returned `negativeAt`: a ledger that goes below zero is
   * refused by the write path (INSUFFICIENT_STOCK) and rendered with a flag by the read path.
   *
   * `unitCost` and `totalValue` are two of the five columns Task 3 granted column-level
   * UPDATE on, so a mistake that tried to rewrite `qty`, `occurredAt`, `projectId` or
   * `itemId` fails loudly at the database rather than quietly rewriting history.
   */
  async recompute(projectId: string, itemId: string, from: ReplayStart): Promise<ReplayResult> {
    return (await this.recomputeLedger(projectId, itemId, from)).result;
  }

  /**
   * `recompute`, returning the rows it replayed as well, so `assertNoNewNegatives` can rebuild
   * the pre-request ledger from the very rows that were valued instead of reading them again.
   *
   * Both of them come through here, so every write path -- a create, a late price, a void, a
   * correction, a transfer -- carries transfer costs across ledgers (D-018): see `propagate`. The
   * first ledger's own result and rows are what is returned, as read by its FIRST replay. The
   * ledgers propagation reaches change cost, never quantity, so the quantities and negative
   * positions the caller judges are exact. Its cost figures are not, after a cycle: if a transfer
   * chain comes back into this ledger (A to B and back to A), the later replay of A rewrites
   * A's stored costs and balance, and the returned result still carries the costs of the first
   * replay. No caller reads cost from it today; one that needs final costs reads the stored rows.
   */
  private async recomputeLedger(
    projectId: string,
    itemId: string,
    from: ReplayStart,
  ): Promise<{ result: ReplayResult; rows: readonly LedgerRow[]; whole: boolean }> {
    const first = await this.recomputeOne(projectId, itemId, from);
    await this.propagate(projectId, itemId, first.changedTransferOuts);
    return { result: first.result, rows: first.rows, whole: first.whole };
  }

  /**
   * D-018: a TRANSFER_IN enters the destination at the replayed cost of the TRANSFER_OUT it was
   * sent by, and that line's `unitCost` reads the same number. Both are stored copies (the
   * destination's replay cannot see the source ledger), so whenever a replay moves a
   * TRANSFER_OUT's cost, the copies are rewritten and the destination ledger is replayed in turn
   * -- which may move a TRANSFER_OUT of its own, and so on, as a worklist.
   *
   * Termination: a receipt's `occurredAt` is never before its dispatch's, and its `createdAt` is
   * always after, so cost only flows forward in time. Each round therefore settles at least the
   * earliest transfer hop still stale, and no ledger needs more replays than the item has live
   * transfer lines, plus one. A line received in parts (D-239) has several TRANSFER_INs and is still
   * ONE hop: a hop is a TRANSFER_OUT's cost, every TRANSFER_IN of its line sits in the one
   * destination ledger after that TRANSFER_OUT, and all of them are re-sourced in the same step, so
   * they queue that ledger once. More receipts never mean more replays. The work is quadratic in an item's transfer lines at worst (two
   * sites shuttling an item k times take about 2k replays): acceptable at pilot scale, to revisit
   * with M4's import volumes.
   *
   * The bound is therefore PER LEDGER, not a flat count: a ledger replayed more often than that
   * within one propagation is a true cycle the forward-in-time argument says cannot exist, and it
   * throws INTERNAL, rolling the whole request back -- never a business answer. A flat cap would
   * turn ordinary long transfer histories into a 500.
   *
   * No new lock: the ledger lock is the ITEM row, which already covers that item's ledger in
   * every project, and propagation never leaves the item.
   */
  private async propagate(projectId: string, itemId: string, changed: readonly ChangedTransferOut[]): Promise<void> {
    // The worklist: each project still to replay, in first-reached order, with the TRANSFER_INs re-sourced in it since
    // it was queued. A project reached again while still queued gains ids, not a second entry; its replay resumes from
    // before the earliest of them (D-195).
    const pending = new Map<string, Set<string>>();
    const enqueue = (resourced: readonly { projectId: string; movementId: string }[]) => {
      for (const { projectId: id, movementId } of resourced) {
        const ids = pending.get(id) ?? new Set<string>();
        ids.add(movementId);
        pending.set(id, ids);
      }
    };
    enqueue(await this.carryTransferCosts(changed));
    if (pending.size === 0) return;

    // Read once, only when propagation has somewhere to go: a save that moves no transfer cost
    // pays nothing for the bound.
    const bound =
      (await this.prisma.db.transferLine.count({
        where: { itemId, transfer: { status: { not: TransferStatus.CANCELLED } } },
      })) + 1;
    const replays = new Map<string, number>([[projectId, 1]]);
    while (pending.size > 0) {
      const [next, ids] = pending.entries().next().value!;
      pending.delete(next);
      const count = (replays.get(next) ?? 0) + 1;
      if (count > bound) {
        throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, {
          reason: 'transfer cost propagation did not converge',
          itemId,
          projectId: next,
          replays: count,
          bound,
        });
      }
      replays.set(next, count);
      const replayed = await this.recomputeOne(next, itemId, { movementIds: [...ids] });
      enqueue(await this.carryTransferCosts(replayed.changedTransferOuts));
    }
  }

  /**
   * Writes each changed TRANSFER_OUT's new cost onto its transfer line and onto every live
   * TRANSFER_IN of the line (one for each receipt, D-239), returning each TRANSFER_IN it re-sourced with its project: those ledgers must now be
   * replayed, each from before the rows named. A line still in
   * transit has no TRANSFER_IN, so only its `unitCost` moves; a line received at zero has none
   * either. A cancelled line's TRANSFER_OUT is voided, so the replay never values it and it is
   * never reported here.
   */
  private async carryTransferCosts(
    changed: readonly ChangedTransferOut[],
  ): Promise<{ projectId: string; movementId: string }[]> {
    if (changed.length === 0) return [];
    const costs = new Map(changed.map((c) => [c.id, c.unitCost]));
    const links = await this.prisma.db.movement.findMany({
      where: { id: { in: [...costs.keys()] }, transferLineId: { not: null } },
      select: { id: true, transferLineId: true },
    });

    const destinations: { projectId: string; movementId: string }[] = [];
    for (const link of links) {
      const unitCost = costs.get(link.id)!;
      const transferLineId = link.transferLineId!;
      await this.prisma.db.transferLine.updateMany({
        where: { id: transferLineId },
        data: { unitCost: unitCost.toString() },
      });
      const receipts = await this.prisma.db.movement.findMany({
        where: { transferLineId, type: MovementType.TRANSFER_IN, voided: false },
        select: { id: true, projectId: true, sourceUnitCost: true },
      });
      for (const received of receipts) {
        if (received.sourceUnitCost !== null && unitCost.equals(received.sourceUnitCost.toString())) continue;
        await this.prisma.db.movement.updateMany({
          where: { id: received.id },
          data: { sourceUnitCost: unitCost.toString() },
        });
        destinations.push({ projectId: received.projectId, movementId: received.id });
      }
    }
    return destinations;
  }

  /**
   * One ledger's read-replay-write, reporting the TRANSFER_OUT rows whose unit cost it moved, and whether it replayed
   * the whole ledger (`whole`; `rows` is then the whole ledger too).
   *
   * With movement ids, it resumes (D-195):
   *  1. The earliest of those rows in this ledger, by ledger position. None (the ids are all in other ledgers, or
   *     there are none) means nothing here says where to resume, so the whole ledger is replayed.
   *  2. The segment from the latest trusted checkpoint strictly BEFORE that row. A checkpoint at the row itself holds
   *     the row's old contribution, so it is never used.
   *  3. While a RETURN_FROM_SITE in the segment names a row of this ledger at or before the checkpoint, the segment
   *     is read again from before that row: the fold carries no issue costs (D-019), so the return must be replayed in
   *     the same fold as its issue. Each round moves the bound strictly earlier, so the loop ends.
   *  4. No such checkpoint (none stored before the row, or the balance not stamped by this release) means the segment
   *     already is the whole ledger, from its first row, and it is replayed as such.
   *  5. Otherwise the fold resumes from the checkpoint's state over the segment's rows, with the VOID pairs that cross
   *     the segment's edge from `segmentContext`. The changed rows are written, the checkpoints after the resumed one
   *     are replaced, and the balance is written with both stamps.
   */
  private async recomputeOne(
    projectId: string,
    itemId: string,
    from: ReplayStart,
  ): Promise<{ result: ReplayResult; rows: readonly LedgerRow[]; changedTransferOuts: ChangedTransferOut[]; whole: boolean }> {
    await this.takeLock(itemId);
    const key = { projectId, itemId };
    if (from === 'FULL') return this.replayWhole(key, await this.readLedger(projectId, itemId));

    const earliest = await this.earliestRow(key, from.movementIds);
    if (earliest === null) return this.replayWhole(key, await this.readLedger(projectId, itemId));

    let [segment] = await this.readSegments(key, [{ stateAt: { kind: 'BEFORE_ROW', key: earliest }, rowsAfter: null, until: { kind: 'END' } }]);
    while (segment!.returnSourceBefore !== null) {
      [segment] = await this.readSegments(key, [
        { stateAt: { kind: 'BEFORE_ROW', key: segment!.returnSourceBefore }, rowsAfter: null, until: { kind: 'END' } },
      ]);
    }
    const { from: start, rows } = segment!;
    // No checkpoint to resume from: the segment holds every row of the ledger, so it is the whole replay's input.
    if (start === null) return this.replayWhole(key, rows);

    const { final: _final, checkpoints, ...result } = replayFrom(start.state, toEngine(rows), segmentContext(rows, this.checkpointEvery));
    assertStorable(key, result);
    const { writes, changedTransferOuts } = diffValuations(rows, result.movements);
    await this.writeValuations(writes);
    await this.replaceCheckpoints(key, start, checkpoints);
    await this.writeBalance(key, result, new Date());
    return { result, rows, changedTransferOuts, whole: false };
  }

  /**
   * The whole-ledger replay of `rows` (the ledger's every row, in ledger order) and its writes (M24, Task 4's path): from
   * the empty state, so `WHOLE_LEDGER`'s empty void sets are exact, since every VOID and its target are among the rows.
   * The checkpoints it emits replace all the ledger's stored ones.
   */
  private async replayWhole(
    key: LedgerKey,
    rows: readonly LedgerRow[],
  ): Promise<{ result: ReplayResult; rows: readonly LedgerRow[]; changedTransferOuts: ChangedTransferOut[]; whole: true }> {
    const full = replayFrom(ZERO_STATE, toEngine(rows), { ...WHOLE_LEDGER, checkpointEvery: this.checkpointEvery });
    const { final: _final, checkpoints, ...result } = full;

    assertStorable(key, result);
    const { writes, changedTransferOuts } = diffValuations(rows, result.movements);
    await this.writeValuations(writes);
    await this.replaceCheckpoints(key, null, checkpoints);
    await this.writeBalance(key, result, new Date());

    return { result, rows, changedTransferOuts, whole: true };
  }

  /** `ids` grouped by the ledger (`ledgerKey`) each is a row of, in ONE read; an id that is no movement is left out. */
  private async idsByLedger(ids: readonly string[]): Promise<Map<string, string[]>> {
    const byLedger = new Map<string, string[]>();
    if (ids.length === 0) return byLedger;
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<{ id: string; projectId: string; itemId: string }[]>`
      SELECT "id"::text AS id, "projectId"::text AS "projectId", "itemId"::text AS "itemId" FROM "movements"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ANY(${[...ids]}::uuid[])`;
    for (const row of rows) {
      const key = ledgerKey(row);
      const list = byLedger.get(key);
      if (list) list.push(row.id);
      else byLedger.set(key, [row.id]);
    }
    return byLedger;
  }

  /** The earliest of `ids` that is a row of this ledger, by ledger position; null when none is. */
  private async earliestRow(key: LedgerKey, ids: readonly string[]): Promise<MovementOrderKey | null> {
    if (ids.length === 0) return null;
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<MovementOrderKey[]>`
      SELECT "occurredAt", "createdAt", "id"::text AS id FROM "movements"
      WHERE "companyId" = ${companyId}::uuid AND "projectId" = ${key.projectId}::uuid AND "itemId" = ${key.itemId}::uuid
        AND "id" = ANY(${[...ids]}::uuid[])
      ORDER BY "occurredAt", "createdAt", "movements"."id"
      LIMIT 1`;
    return rows[0] ?? null;
  }

  /**
   * Every changed movement's `unitCost` and `totalValue` in ONE statement (M24), where there was one `updateMany` per
   * row. `unitCost` and `totalValue` are in the app role's column-level UPDATE grant on `movements`; no other column
   * is named. The company is stated as well as enforced by RLS: the tenancy extension does not rewrite raw SQL.
   *
   * Every id is a row of this ledger just read under the ledger lock, so the statement must touch exactly as many rows
   * as it was given. Anything else means the ledger changed under the lock or a row was hidden from the app role, and
   * the request is rolled back rather than left half-valued.
   */
  private async writeValuations(writes: readonly ValuationWrite[]): Promise<void> {
    if (writes.length === 0) return;
    const { companyId } = currentTenant();
    const ids = writes.map((w) => w.id);
    const costs = writes.map((w) => w.unitCost);
    const totals = writes.map((w) => w.totalValue);
    const touched = await this.prisma.db.$executeRaw`
      UPDATE "movements" AS m
      SET "unitCost" = v."unitCost", "totalValue" = v."totalValue"
      FROM unnest(${ids}::uuid[], ${costs}::numeric[], ${totals}::numeric[]) AS v(id, "unitCost", "totalValue")
      WHERE m."companyId" = ${companyId}::uuid AND m.id = v.id`;
    if (touched !== writes.length) {
      throw new Error(`batched valuation write touched ${touched} of ${writes.length} rows`);
    }
  }

  /**
   * The ledger's `item_balances` row, inserted or updated in one statement. `updatedAt` and `checkpointStamp` take the
   * same instant, on insert as on update: a row whose two stamps match was last written by this release's full
   * replay together with its checkpoints (M24, D-195). `createdAt` keeps its column default on insert and is never
   * updated. Both columns are `timestamp(3)` holding UTC, so the instant is converted to UTC whatever the session's
   * zone (the `utc` idiom of `jobs/metrics-rollup.ts`).
   */
  private async writeBalance(key: LedgerKey, result: ReplayResult, stamp: Date): Promise<void> {
    const { companyId } = currentTenant();
    await this.prisma.db.$executeRaw`
      INSERT INTO "item_balances" ("projectId", "itemId", "companyId", "qty", "avgCost", "value", "updatedAt", "checkpointStamp")
      VALUES (${key.projectId}::uuid, ${key.itemId}::uuid, ${companyId}::uuid, ${result.qty.toString()}::numeric,
        ${result.avgCost.toString()}::numeric, ${result.value.toString()}::numeric,
        (${stamp}::timestamptz AT TIME ZONE 'UTC'), (${stamp}::timestamptz AT TIME ZONE 'UTC'))
      ON CONFLICT ("projectId", "itemId") DO UPDATE SET
        "qty" = EXCLUDED."qty",
        "avgCost" = EXCLUDED."avgCost",
        "value" = EXCLUDED."value",
        "updatedAt" = EXCLUDED."updatedAt",
        "checkpointStamp" = EXCLUDED."checkpointStamp"`;
  }

  /**
   * Replaces one ledger's stored checkpoints from `after` on (every one, when `after` is null) with `checkpoints`: one
   * DELETE, then one INSERT from arrays. A checkpoint's position is ("occurredAt", "movementCreatedAt", "movementId"),
   * compared as a row the way the ledger orders movements. The average is written as `toFixed()`, every digit and
   * never exponent notation (D-013), and read back with `new Decimal(text)`.
   *
   * Timestamps cross as ISO strings cast to `timestamp(3)`: a time zone in the input is ignored by that cast, so the
   * stored value is the UTC wall time Prisma writes for a `DateTime`, whatever the session's zone.
   */
  private async replaceCheckpoints(
    key: LedgerKey,
    after: MovementOrderKey | null,
    checkpoints: readonly StateAt[],
  ): Promise<void> {
    const { companyId } = currentTenant();
    if (after === null) {
      await this.prisma.db.$executeRaw`
        DELETE FROM "ledger_checkpoints"
        WHERE "companyId" = ${companyId}::uuid AND "projectId" = ${key.projectId}::uuid AND "itemId" = ${key.itemId}::uuid`;
    } else {
      await this.prisma.db.$executeRaw`
        DELETE FROM "ledger_checkpoints"
        WHERE "companyId" = ${companyId}::uuid AND "projectId" = ${key.projectId}::uuid AND "itemId" = ${key.itemId}::uuid
          AND ("occurredAt", "movementCreatedAt", "movementId")
            > (${after.occurredAt.toISOString()}::timestamp(3), ${after.createdAt.toISOString()}::timestamp(3), ${after.id}::uuid)`;
    }
    if (checkpoints.length === 0) return;
    const ids = checkpoints.map((c) => c.id);
    const occurredAt = checkpoints.map((c) => c.occurredAt.toISOString());
    const createdAt = checkpoints.map((c) => c.createdAt.toISOString());
    const rowsFolded = checkpoints.map((c) => String(c.state.rowsFolded));
    const qty = checkpoints.map((c) => c.state.qty.toFixed());
    const avgCost = checkpoints.map((c) => c.state.avgCost.toFixed());
    const pricePending = checkpoints.map((c) => String(c.state.pricePendingCount));
    await this.prisma.db.$executeRaw`
      INSERT INTO "ledger_checkpoints" ("companyId", "projectId", "itemId", "movementId", "occurredAt",
        "movementCreatedAt", "rowsFolded", "qty", "avgCost", "pricePendingCount")
      SELECT ${companyId}::uuid, ${key.projectId}::uuid, ${key.itemId}::uuid, v."movementId", v."occurredAt",
        v."movementCreatedAt", v."rowsFolded", v."qty", v."avgCost", v."pricePendingCount"
      FROM unnest(${ids}::uuid[], ${occurredAt}::timestamp(3)[], ${createdAt}::timestamp(3)[], ${rowsFolded}::integer[],
        ${qty}::numeric[], ${avgCost}::text[], ${pricePending}::integer[])
        AS v("movementId", "occurredAt", "movementCreatedAt", "rowsFolded", "qty", "avgCost", "pricePendingCount")`;
  }

  /**
   * The ledger write lock: `FOR NO KEY UPDATE` on the item row. Private, so no caller can
   * take the lock without the balance read it exists for: `lockLedgers` is the only way in.
   * (The read alone is public as `availableQty`, for a caller already holding the lock.)
   *
   * `$queryRaw` is not rewritten by the tenancy extension, so the company is stated
   * explicitly; RLS applies as well, so a foreign id locks nothing and reads as NOT_FOUND.
   * A missing lock must never read as a taken one.
   */
  private async takeLock(itemId: string): Promise<void> {
    const { companyId } = currentTenant();
    const locked = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "items"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ${itemId}::uuid
      FOR NO KEY UPDATE`;
    if (locked.length !== 1) throw DomainException.notFound('item');
  }

  /**
   * Several ledgers' rows in ONE query, keyed by `ledgerKey`, each in the ledger order `readLedger`
   * returns (a ledger with no rows maps to `[]`). For a caller that judges many ledgers at once (the
   * MOVEMENTS import's negative preview, D-042): one round trip instead of one per ledger. Read-only;
   * it takes no lock, so a caller that decides on the rows holds the locks (`lockLedgers`) itself.
   */
  async readLedgers(keys: readonly LedgerKey[]): Promise<Map<string, LedgerRow[]>> {
    const ledgers = distinct(keys);
    const out = new Map<string, LedgerRow[]>(ledgers.map((key) => [ledgerKey(key), []]));
    if (ledgers.length === 0) return out;
    const itemsByProject = new Map<string, string[]>();
    for (const { projectId, itemId } of ledgers) itemsByProject.set(projectId, [...(itemsByProject.get(projectId) ?? []), itemId]);
    const rows = await this.prisma.db.movement.findMany({
      where: { OR: [...itemsByProject].map(([projectId, itemIds]) => ({ projectId, itemId: { in: itemIds } })) },
      select: { ...LEDGER_SELECT, projectId: true, itemId: true },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const { projectId, itemId, ...row } of rows) out.get(ledgerKey({ projectId, itemId }))?.push(row);
    return out;
  }

  /**
   * Segments of one ledger, one per request, in ONE statement (M24, D-195). Read-only, no lock: a caller that writes on
   * what it reads holds the ledger lock itself (`recomputeOne` takes it first).
   *
   * For each request, the statement finds the latest checkpoint before `stateAt` (and before `checkpointBefore`, when
   * set), then the rows after it (all rows when
   * there is none) and before `until`: every row before `stateAt` (the tail), then the first `rowsAfter` rows not
   * before it. Checkpoints count only while the ledger's balance is stamped by this release (`checkpointStamp =
   * updatedAt`, set together by `writeBalance`); an unstamped balance, or no balance row, reads as no checkpoint, so the
   * segment starts at the ledger's first row. Each row carries `reversed` and `voidOfLedgerRow`, worked out over the
   * whole ledger, which is what `segmentContext` needs for a fold over the segment alone.
   *
   * Every CTE states the company and the ledger (the tenancy extension does not rewrite raw SQL; RLS applies as well).
   * The checkpoint lookup walks `ledger_checkpoints_lookup_idx` backwards, and the rows come off the movements replay
   * index `(companyId, projectId, itemId, occurredAt, createdAt, id)`: the lower bound is always a row comparison (an
   * empty one when there is no checkpoint), never an OR.
   */
  async readSegments(key: LedgerKey, requests: readonly SegmentRequest[]): Promise<LedgerSegment[]> {
    if (requests.length === 0) return [];
    const { companyId } = currentTenant();
    const { projectId, itemId } = key;
    // The ledger, stated per table alias (aliases are SQL text, so each is written out rather than spliced in).
    const ledger = {
      b: Prisma.sql`b."companyId" = ${companyId}::uuid AND b."projectId" = ${projectId}::uuid AND b."itemId" = ${itemId}::uuid`,
      c: Prisma.sql`c."companyId" = ${companyId}::uuid AND c."projectId" = ${projectId}::uuid AND c."itemId" = ${itemId}::uuid`,
      m: Prisma.sql`m."companyId" = ${companyId}::uuid AND m."projectId" = ${projectId}::uuid AND m."itemId" = ${itemId}::uuid`,
      t: Prisma.sql`t."companyId" = ${companyId}::uuid AND t."projectId" = ${projectId}::uuid AND t."itemId" = ${itemId}::uuid`,
      v: Prisma.sql`v."companyId" = ${companyId}::uuid AND v."projectId" = ${projectId}::uuid AND v."itemId" = ${itemId}::uuid`,
    };
    const rowColumns = Prisma.sql`m."id", m."occurredAt", m."createdAt", m."type", m."direction", m."qty", m."unitPrice", m."pricePending",
      m."sourceUnitCost", m."voided", m."voidsMovementId", m."sourceMovementId", m."unitCost", m."totalValue"`;

    // One parenthesised query per request, each with its own CTEs (their names are scoped to it), tagged with the
    // request's index; all of them see `trust`.
    const parts = requests.map(
      (request, i) => Prisma.sql`(
        WITH
        -- The latest checkpoint before stateAt and checkpointBefore, or none when the balance is not stamped.
        cp AS (
          SELECT c."movementId" AS id, c."occurredAt", c."movementCreatedAt" AS "createdAt", c."rowsFolded", c."qty",
            c."avgCost", c."pricePendingCount"
          FROM "ledger_checkpoints" c
          WHERE ${ledger.c} AND (SELECT trusted FROM trust) AND ${before(request.stateAt, CHECKPOINT_POSITION)}
            AND ${before(request.checkpointBefore ?? { kind: 'END' }, CHECKPOINT_POSITION)}
          ORDER BY c."occurredAt" DESC, c."movementCreatedAt" DESC, c."movementId" DESC
          LIMIT 1),
        -- Exactly one row: the checkpoint's position, or one before every row when there is none.
        lo AS (
          SELECT COALESCE(cp."occurredAt", '-infinity'::timestamp) AS "occurredAt",
            COALESCE(cp."createdAt", '-infinity'::timestamp) AS "createdAt",
            COALESCE(cp.id, '00000000-0000-0000-0000-000000000000'::uuid) AS id
          FROM (SELECT 1) AS one LEFT JOIN cp ON TRUE),
        -- The tail (rows before stateAt), then the first rowsAfter rows not before it; all after lo, before until.
        seg AS (
          (SELECT ${rowColumns}, TRUE AS "inTail"
            FROM lo JOIN "movements" m
              ON ${ledger.m} AND (m."occurredAt", m."createdAt", m."id") > (lo."occurredAt", lo."createdAt", lo.id)
            WHERE ${before(request.stateAt, MOVEMENT_POSITION)} AND ${before(request.until, MOVEMENT_POSITION)})
          UNION ALL
          (SELECT ${rowColumns}, FALSE AS "inTail"
            FROM lo JOIN "movements" m
              ON ${ledger.m} AND (m."occurredAt", m."createdAt", m."id") > (lo."occurredAt", lo."createdAt", lo.id)
            WHERE NOT (${before(request.stateAt, MOVEMENT_POSITION)}) AND ${before(request.until, MOVEMENT_POSITION)}
            ORDER BY m."occurredAt", m."createdAt", m."id"
            LIMIT ${request.rowsAfter}::integer)),
        -- The earliest row of this ledger that a live return in the segment names and that is at or before the checkpoint.
        rs AS (
          SELECT m."id", m."occurredAt", m."createdAt"
          FROM seg r JOIN cp ON TRUE
            JOIN "movements" m ON ${ledger.m} AND m."id" = r."sourceMovementId"
          WHERE r."type" = 'RETURN_FROM_SITE' AND NOT r."voided"
            AND (m."occurredAt", m."createdAt", m."id") <= (cp."occurredAt", cp."createdAt", cp.id)
          ORDER BY m."occurredAt", m."createdAt", m."id"
          LIMIT 1)
        SELECT ${i}::integer AS req, 'row' AS kind, s."id"::text AS id, s."occurredAt", s."createdAt",
          s."type"::text AS type, s."direction"::text AS direction, s."qty", s."unitPrice", s."pricePending",
          s."sourceUnitCost", s."voided", s."voidsMovementId"::text AS "voidsMovementId",
          s."sourceMovementId"::text AS "sourceMovementId", s."unitCost", s."totalValue",
          EXISTS (SELECT 1 FROM "movements" v WHERE ${ledger.v} AND v."type" = 'VOID' AND NOT v."voided"
            AND v."voidsMovementId" = s."id") AS reversed,
          (s."type" = 'VOID' AND EXISTS (SELECT 1 FROM "movements" t WHERE ${ledger.t} AND t."id" = s."voidsMovementId"))
            AS "voidOfLedgerRow",
          s."inTail", NULL::integer AS "rowsFolded", NULL::text AS "checkpointAvgCost", NULL::integer AS "pricePendingCount"
        FROM seg s
        UNION ALL
        SELECT ${i}::integer, 'from', cp.id::text, cp."occurredAt", cp."createdAt", NULL::text, NULL::text, cp."qty",
          NULL::numeric, NULL::boolean, NULL::numeric, NULL::boolean, NULL::text, NULL::text, NULL::numeric, NULL::numeric,
          NULL::boolean, NULL::boolean, NULL::boolean, cp."rowsFolded", cp."avgCost", cp."pricePendingCount"
        FROM cp
        UNION ALL
        SELECT ${i}::integer, 'returnSource', rs."id"::text, rs."occurredAt", rs."createdAt", NULL::text, NULL::text,
          NULL::numeric, NULL::numeric, NULL::boolean, NULL::numeric, NULL::boolean, NULL::text, NULL::text, NULL::numeric,
          NULL::numeric, NULL::boolean, NULL::boolean, NULL::boolean, NULL::integer, NULL::text, NULL::integer
        FROM rs)`,
    );

    const found = await this.prisma.db.$queryRaw<SegmentSqlRow[]>`
      WITH trust AS (
        SELECT EXISTS (SELECT 1 FROM "item_balances" b WHERE ${ledger.b} AND b."checkpointStamp" = b."updatedAt") AS trusted)
      SELECT * FROM (${Prisma.join(parts, '\nUNION ALL\n')}) AS segments`;

    const segments: LedgerSegment[] = requests.map(() => ({ from: null, rows: [], tailLength: 0, returnSourceBefore: null }));
    for (const row of found) {
      const segment = segments[row.req]!;
      const position = { id: row.id, occurredAt: row.occurredAt, createdAt: row.createdAt };
      if (row.kind === 'from') {
        segment.from = {
          ...position,
          state: {
            qty: new Decimal(row.qty!.toString()),
            avgCost: new Decimal(row.checkpointAvgCost!),
            pricePendingCount: row.pricePendingCount!,
            rowsFolded: row.rowsFolded!,
          },
        };
      } else if (row.kind === 'returnSource') {
        segment.returnSourceBefore = position;
      } else {
        segment.rows.push({
          ...position,
          type: row.type as LedgerRow['type'],
          direction: row.direction as LedgerRow['direction'],
          qty: row.qty!,
          unitPrice: row.unitPrice,
          pricePending: row.pricePending!,
          sourceUnitCost: row.sourceUnitCost,
          voided: row.voided!,
          voidsMovementId: row.voidsMovementId,
          sourceMovementId: row.sourceMovementId,
          unitCost: row.unitCost,
          totalValue: row.totalValue,
          reversed: row.reversed!,
          voidOfLedgerRow: row.voidOfLedgerRow!,
        });
        if (row.inTail) segment.tailLength += 1;
      }
    }
    // The statement's UNION ALL promises no order; the ledger's is restored here.
    for (const segment of segments) segment.rows.sort(compareMovements);
    return segments;
  }

  /**
   * The ledger in the deterministic order of `movement-order.ts`, which is the Task 3
   * index's order, so `replay` needs no sort of its own.
   */
  private readLedger(projectId: string, itemId: string): Promise<LedgerRow[]> {
    return this.prisma.db.movement.findMany({
      where: { projectId, itemId },
      select: LEDGER_SELECT,
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  }
}

/**
 * A database row as the engine reads it. Decimals cross as strings rather than being cast:
 * Prisma's Decimal and the engine's are different classes from different bundles, and a
 * structural cast between them would compile today and break on a dependency bump.
 */
export function toEngine(rows: readonly LedgerRow[]): LedgerMovement[] {
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    direction: row.direction,
    qty: row.qty.toString(),
    unitPrice: row.unitPrice === null ? null : row.unitPrice.toString(),
    pricePending: row.pricePending,
    sourceUnitCost: row.sourceUnitCost === null ? null : row.sourceUnitCost.toString(),
    voided: row.voided,
    voidsMovementId: row.voidsMovementId,
    sourceMovementId: row.sourceMovementId,
    occurredAt: row.occurredAt,
    createdAt: row.createdAt,
  }));
}
