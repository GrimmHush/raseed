import type { Prisma } from '@prisma/client';
import type { TenantDb } from '../tenancy/tenant.extension';

const after = (row: { after: Prisma.JsonValue }, key: string): number => {
  const v = row.after !== null && typeof row.after === 'object' && !Array.isArray(row.after) ? row.after[key] : undefined;
  return typeof v === 'string' ? Date.parse(v) : Number.NaN;
};

/**
 * M17b (O3, R1): how far the company had paid before a terms notice went out. The latest `after.periodEndsAt` of the
 * subscription's `SUBSCRIPTION_RENEWED` audit rows written before `noticeFrom` (the same rows the invoice PDF reads a
 * payment's period from), or null when there are none. Read through the tenant `db`, so RLS scopes it to the company.
 * The max over every row, not the newest row's end, so the answer does not depend on the order rows were written in.
 *
 * Refunded time is not covered (fix round 1): as `billing:refund-unused` reads them, a `SUBSCRIPTION_REFUND_RECORDED`
 * row written at or after a renewal row cuts that renewal's period at its `after.cutoff` (whenever the refund was
 * recorded, before or after the notice), and a period starting at or after the cutoff counts for nothing. So an
 * objector refunded and paying again later is on the new terms from that new period.
 *
 * Filtered by `entityId` (the subscription), so the `(companyId, entity, entityId)` index serves it rather than a scan of
 * every audit row the company wrote before the notice.
 */
export async function coveredBeforeNotice(db: TenantDb, subscriptionId: string, noticeFrom: Date): Promise<Date | null> {
  const select = { at: true, after: true } as const;
  const renewals = await db.auditLog.findMany({
    where: { action: 'SUBSCRIPTION_RENEWED', entity: 'Subscription', entityId: subscriptionId, at: { lt: noticeFrom } },
    select,
  });
  if (renewals.length === 0) return null;
  const refunds = await db.auditLog.findMany({ where: { action: 'SUBSCRIPTION_REFUND_RECORDED', entity: 'Subscription', entityId: subscriptionId }, select });
  let latest: number | null = null;
  for (const row of renewals) {
    const start = after(row, 'periodStartsAt');
    let end = after(row, 'periodEndsAt');
    if (!Number.isFinite(end)) continue;
    for (const refund of refunds) {
      if (refund.at.getTime() < row.at.getTime()) continue;
      const cut = after(refund, 'cutoff');
      if (!Number.isFinite(cut)) continue;
      if (Number.isFinite(start) && start >= cut) end = Number.NaN;
      else if (cut < end) end = cut;
      if (!Number.isFinite(end)) break;
    }
    if (Number.isFinite(end) && (latest === null || end > latest)) latest = end;
  }
  return latest === null ? null : new Date(latest);
}
