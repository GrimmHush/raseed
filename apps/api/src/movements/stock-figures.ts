import { TransferStatus, UNIT_COST_DP, dec, type Decimal } from '@raseed/shared';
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
