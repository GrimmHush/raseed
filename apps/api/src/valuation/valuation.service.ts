import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal, dec } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { replay, type LedgerMovement, type ReplayResult } from './replay';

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
  occurredAt: true,
  createdAt: true,
  unitCost: true,
  totalValue: true,
} satisfies Prisma.MovementSelect;

type LedgerRow = Prisma.MovementGetPayload<{ select: typeof LEDGER_SELECT }>;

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
  constructor(private readonly prisma: PrismaService) {}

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
    await this.takeLock(itemId);

    // Read after the lock, never before it: the number a caller decides on must be the
    // number no concurrent writer can still change.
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
   * The negative positions the ledger had WITHOUT one movement: the same replay over the same
   * rows, with that row removed.
   *
   * It is the verdict a writer would have got before it inserted, recovered after the fact.
   * That identity holds only for a caller inside the request transaction that inserted the
   * row and still holds the ledger lock -- nobody else can have committed a change to this
   * ledger in between, so "the rows now, minus mine" IS the ledger as it was. `recompute`
   * rewrites `unitCost` and `totalValue` and nothing else, and a negative position depends on
   * quantities, directions and void state alone, so running after the write changes no answer.
   *
   * Removing the row from the window also removes it from the void bookkeeping (M2: a VOID
   * that is not there cannot cancel its target), which is what makes this the pre-insert
   * ledger rather than merely the ledger with one fewer row.
   */
  async negativeWithout(projectId: string, itemId: string, movementId: string): Promise<string[]> {
    const rows = await this.readLedger(projectId, itemId);
    return replay(toEngine(rows.filter((row) => row.id !== movementId))).negativeAt;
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
    await this.takeLock(itemId);
    const rows = await this.readLedger(projectId, itemId);
    const result = replay(toEngine(rows));

    const stored = new Map(rows.map((row) => [row.id, row]));
    for (const valued of result.movements) {
      const before = stored.get(valued.id);
      // Only rows whose stored pair differs are written. Appending a movement leaves
      // every earlier row unchanged, so the common case writes one row instead of the
      // whole ledger -- which is what keeps section 13's 500ms movement save reachable
      // once an item has thousands of movements. A late price entry or a back-dated
      // movement still rewrites everything from its own position onward.
      if (
        before &&
        before.unitCost !== null &&
        before.totalValue !== null &&
        valued.unitCost.equals(before.unitCost.toString()) &&
        valued.totalValue.equals(before.totalValue.toString())
      ) {
        continue;
      }
      await this.prisma.db.movement.updateMany({
        where: { id: valued.id },
        data: { unitCost: valued.unitCost.toString(), totalValue: valued.totalValue.toString() },
      });
    }

    await this.prisma.db.itemBalance.upsert({
      where: { projectId_itemId: { projectId, itemId } },
      create: tenantCreate<Prisma.ItemBalanceUncheckedCreateInput>({
        projectId,
        itemId,
        qty: result.qty.toString(),
        avgCost: result.avgCost.toString(),
        value: result.value.toString(),
      }),
      update: {
        qty: result.qty.toString(),
        avgCost: result.avgCost.toString(),
        value: result.value.toString(),
      },
    });

    return result;
  }

  /**
   * The ledger write lock: `FOR NO KEY UPDATE` on the item row. Private, so no caller can
   * take the lock without the read it exists for, or take the read without the lock.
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
function toEngine(rows: readonly LedgerRow[]): LedgerMovement[] {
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
    occurredAt: row.occurredAt,
    createdAt: row.createdAt,
  }));
}
