import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal, ERROR_CODES, MovementType, TransferStatus, dec } from '@raseed/shared';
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
  type ReplayResult,
  type StateAt,
  type ValuedMovement,
} from './replay';

/** The injection token of the checkpoint interval (M24, D-195); `ValuationModule` provides it from the environment. */
export const LEDGER_CHECKPOINT_EVERY = Symbol('LEDGER_CHECKPOINT_EVERY');
/** The interval when none is injected (a CLI or a unit test that builds the service by hand); env.ts's default too. */
export const DEFAULT_CHECKPOINT_EVERY = 256;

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

/** One (projectId, itemId) ledger. */
export interface LedgerKey {
  projectId: string;
  itemId: string;
}

/** The map key every multi-ledger method uses: `${projectId}:${itemId}`. */
export function ledgerKey({ projectId, itemId }: LedgerKey): string {
  return `${projectId}:${itemId}`;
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
 * Persists what the pure engine computes (HANDOVER section 7.3).
 *
 * Every method must run inside the request transaction: the ledger write lock is held
 * until that transaction commits, which is the only thing that makes read-replay-write
 * safe under concurrency.
 *
 * D-012: the whole (projectId, itemId) ledger is replayed, not just the window from a
 * changed movement's `occurredAt` forward as HANDOVER section 7.3's wording suggests. The
 * engine is pure and the ledger is indexed for exactly this read, so a partial replay buys
 * a constant factor in exchange for a second code path that can disagree with the first.
 * Revisit if section 13's 2s item-card target is missed at 10k movements -- measure first
 * and record the measurement.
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
   * method sorts.
   *
   * Every balance is read after the LAST lock, never between them: until then a concurrent
   * writer on a later item can still change what an earlier read returned for it.
   */
  async lockLedgers(keys: readonly LedgerKey[]): Promise<Map<string, Decimal>> {
    const ledgers = distinct(keys);
    const itemIds = [...new Set(ledgers.map((key) => key.itemId))].sort();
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
   * Replays the ledger WITHOUT writing anything.
   *
   * Separate from `recompute` so a read path (the item card) cannot accidentally write:
   * after Task 3's `REVOKE UPDATE ON "movements"` a GET that called `recompute` would fail
   * at the database, and the distinction has to be visible at the call site rather than
   * remembered.
   */
  async project(projectId: string, itemId: string): Promise<ProjectedLedger> {
    const rows = await this.readLedger(projectId, itemId);
    // The rows come back with the result because the engine omits voided rows and cancelled
    // VOID pairs from `movements`: a reader that must show them (the item card) needs the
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
   *    one replay, which is all M1 paid.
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
    for (const { projectId, itemId } of distinct(delta.keys)) {
      const { result, rows } = await this.recomputeLedger(projectId, itemId);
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
   * Replays the whole (projectId, itemId) ledger and writes the result: every movement's
   * `unitCost` and `totalValue`, plus the `ItemBalance` row. A write path only.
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
  async recompute(projectId: string, itemId: string): Promise<ReplayResult> {
    return (await this.recomputeLedger(projectId, itemId)).result;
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
  ): Promise<{ result: ReplayResult; rows: readonly LedgerRow[] }> {
    const first = await this.recomputeOne(projectId, itemId);
    await this.propagate(projectId, itemId, first.changedTransferOuts);
    return { result: first.result, rows: first.rows };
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
   * transfer lines, plus one. The work is quadratic in an item's transfer lines at worst (two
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
    const pending: string[] = [];
    const enqueue = (projectIds: readonly string[]) => {
      for (const id of projectIds) if (!pending.includes(id)) pending.push(id);
    };
    enqueue(await this.carryTransferCosts(changed));
    if (pending.length === 0) return;

    // Read once, only when propagation has somewhere to go: a save that moves no transfer cost
    // pays nothing for the bound.
    const bound =
      (await this.prisma.db.transferLine.count({
        where: { itemId, transfer: { status: { not: TransferStatus.CANCELLED } } },
      })) + 1;
    const replays = new Map<string, number>([[projectId, 1]]);
    while (pending.length > 0) {
      const next = pending.shift()!;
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
      const replayed = await this.recomputeOne(next, itemId);
      enqueue(await this.carryTransferCosts(replayed.changedTransferOuts));
    }
  }

  /**
   * Writes each changed TRANSFER_OUT's new cost onto its transfer line and onto the line's live
   * TRANSFER_IN, returning the projects whose ledger must now be replayed. A line still in
   * transit has no TRANSFER_IN, so only its `unitCost` moves; a line received at zero has none
   * either. A cancelled line's TRANSFER_OUT is voided, so the replay never values it and it is
   * never reported here.
   */
  private async carryTransferCosts(changed: readonly ChangedTransferOut[]): Promise<string[]> {
    if (changed.length === 0) return [];
    const costs = new Map(changed.map((c) => [c.id, c.unitCost]));
    const links = await this.prisma.db.movement.findMany({
      where: { id: { in: [...costs.keys()] }, transferLineId: { not: null } },
      select: { id: true, transferLineId: true },
    });

    const destinations: string[] = [];
    for (const link of links) {
      const unitCost = costs.get(link.id)!;
      const transferLineId = link.transferLineId!;
      await this.prisma.db.transferLine.updateMany({
        where: { id: transferLineId },
        data: { unitCost: unitCost.toString() },
      });
      const received = await this.prisma.db.movement.findFirst({
        where: { transferLineId, type: MovementType.TRANSFER_IN, voided: false },
        select: { id: true, projectId: true, sourceUnitCost: true },
      });
      if (!received) continue;
      if (received.sourceUnitCost !== null && unitCost.equals(received.sourceUnitCost.toString())) continue;
      await this.prisma.db.movement.updateMany({
        where: { id: received.id },
        data: { sourceUnitCost: unitCost.toString() },
      });
      destinations.push(received.projectId);
    }
    return destinations;
  }

  /** One ledger's read-replay-write, reporting the TRANSFER_OUT rows whose unit cost it moved. */
  private async recomputeOne(
    projectId: string,
    itemId: string,
  ): Promise<{ result: ReplayResult; rows: readonly LedgerRow[]; changedTransferOuts: ChangedTransferOut[] }> {
    await this.takeLock(itemId);
    const key = { projectId, itemId };
    const rows = await this.readLedger(projectId, itemId);
    // The whole ledger from the empty state, so `WHOLE_LEDGER`'s empty void sets are exact: every VOID and its target
    // are in the window. The checkpoints it emits replace the ledger's stored ones (M24, D-195).
    const full = replayFrom(ZERO_STATE, toEngine(rows), { ...WHOLE_LEDGER, checkpointEvery: this.checkpointEvery });
    const { final: _final, checkpoints, ...result } = full;

    const { writes, changedTransferOuts } = diffValuations(rows, result.movements);
    await this.writeValuations(writes);
    await this.replaceCheckpoints(key, null, checkpoints);
    await this.writeBalance(key, result, new Date());

    return { result, rows, changedTransferOuts };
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
