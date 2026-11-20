import { Prisma } from '@prisma/client';
import { MovementType, TransferStatus, UNIT_COST_DP, dec, roundMoney, type Decimal } from '@raseed/shared';
import { currentTenant } from '../tenancy/tenant-context';
import type { TenantDb } from '../tenancy/tenant.extension';

export interface Balance {
  qty: Decimal;
  avgCost: Decimal;
  value: Decimal;
}

export const ZERO_BALANCE: Balance = {
  qty: dec(0),
  avgCost: dec(0),
  value: dec(0),
};

/**
 * The balance across projects. One project's balance is its own (so its stored average is
 * not re-derived); several are summed and the average re-derived from quantity and value.
 * Shared by the item card's consolidated balance and the consolidated stock reports.
 */
export function combineBalances(balances: readonly Balance[]): Balance {
  if (balances.length === 0) return ZERO_BALANCE;
  if (balances.length === 1) return balances[0]!;
  const qty = balances.reduce((sum, b) => sum.plus(b.qty), dec(0));
  const value = balances.reduce((sum, b) => sum.plus(b.value), dec(0));
  const avgCost = qty.greaterThan(0) ? value.dividedBy(qty).toDecimalPlaces(UNIT_COST_DP) : dec(0);
  return { qty, avgCost, value };
}

/**
 * HANDOVER section 7.5: stock in transit belongs to neither store until received, so it is
 * reported beside `qty`, never inside it. It is the sent quantity of every DISPATCHED line of
 * the item leaving or entering the project in scope (every project for the consolidated view).
 * A line counts once even when both ends are in scope.
 *
 * Per item: `itemId` limits the read to one item (the item card); without it every item with a
 * line in transit is returned (the consolidated stock on hand). Items with nothing in transit are absent.
 */
export async function inTransitQtyByItem(db: TenantDb, projectId: string | null, itemId?: string): Promise<Map<string, Decimal>> {
  const groups = await db.transferLine.groupBy({
    by: ['itemId'],
    where: {
      ...(itemId === undefined ? {} : { itemId }),
      transfer: {
        status: TransferStatus.DISPATCHED,
        ...(projectId ? { OR: [{ fromProjectId: projectId }, { toProjectId: projectId }] } : {}),
      },
    },
    _sum: { sentQty: true },
  });
  return new Map(groups.map((g) => [g.itemId, dec(g._sum.sentQty?.toString() ?? 0)]));
}

/**
 * The value of stock in transit (D-034): the sent quantity of every DISPATCHED line at the line's
 * unit cost, each line rounded to money as a short value is (D-022), summed in Decimal. A line
 * without a cost (a price-pending receipt's stock) counts 0. `projectId` null is every project.
 */
export async function inTransitValue(db: TenantDb, projectId: string | null): Promise<Decimal> {
  const lines = await db.transferLine.findMany({
    where: {
      transfer: {
        status: TransferStatus.DISPATCHED,
        ...(projectId ? { OR: [{ fromProjectId: projectId }, { toProjectId: projectId }] } : {}),
      },
    },
    select: { sentQty: true, unitCost: true },
  });
  return lines.reduce((sum, l) => sum.plus(roundMoney(dec(l.sentQty.toString()).times(l.unitCost?.toString() ?? 0))), dec(0));
}

/**
 * D-032: values are provisional while a live receipt in scope waits for its price (the shape of
 * the PRICE_PENDING alert's read, without its ACTIVE-project filter: an archived project's pending
 * price still leaves its stock valued provisionally). `projectId` null is every project.
 */
export async function pricesPending(db: TenantDb, projectId: string | null): Promise<boolean> {
  const pending = await db.movement.count({
    where: { type: MovementType.RECEIPT, pricePending: true, voided: false, ...(projectId ? { projectId } : {}) },
  });
  return pending > 0;
}

export interface IssuedFigures {
  itemId: string;
  issues: number;
  issuedQty: Prisma.Decimal;
  issuedValue: Prisma.Decimal;
}

/**
 * Per item, the live ISSUE rows in `[start, end]`: their count, quantity and value. The one read
 * behind the movers report and the dashboard's movers, so the two never disagree.
 */
export async function issuedByItem(db: TenantDb, projectId: string | null, start: Date, end: Date): Promise<IssuedFigures[]> {
  const { companyId } = currentTenant();
  const forProject = projectId ? Prisma.sql`AND m."projectId" = ${projectId}::uuid` : Prisma.empty;
  return db.$queryRaw<IssuedFigures[]>`
    SELECT m."itemId", count(*)::int AS issues, sum(m."qty") AS "issuedQty", COALESCE(sum(m."totalValue"), 0) AS "issuedValue"
    FROM "movements" m
    WHERE m."companyId" = ${companyId}::uuid ${forProject}
      AND m."type" = 'ISSUE' AND m."voided" = false
      AND m."occurredAt" >= ${start} AND m."occurredAt" <= ${end}
    GROUP BY m."itemId"`;
}
