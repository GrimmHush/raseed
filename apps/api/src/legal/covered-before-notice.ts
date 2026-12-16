import type { TenantDb } from '../tenancy/tenant.extension';

/**
 * M17b (O3, R1): how far the company had paid before a terms notice went out. The latest `after.periodEndsAt` of the
 * company's `SUBSCRIPTION_RENEWED` audit rows written before `noticeFrom` (the same rows the invoice PDF reads a
 * payment's period from), or null when there are none. Read through the tenant `db`, so RLS scopes it to the company.
 * The latest end, not the newest row's: a renewal paid ahead may be followed by an older period's row.
 */
export async function coveredBeforeNotice(db: TenantDb, noticeFrom: Date): Promise<Date | null> {
  const rows = await db.auditLog.findMany({
    where: { action: 'SUBSCRIPTION_RENEWED', entity: 'Subscription', at: { lt: noticeFrom } },
    select: { after: true },
  });
  let latest: number | null = null;
  for (const row of rows) {
    const end = row.after !== null && typeof row.after === 'object' && !Array.isArray(row.after) ? row.after.periodEndsAt : undefined;
    const t = typeof end === 'string' ? Date.parse(end) : Number.NaN;
    if (Number.isFinite(t) && (latest === null || t > latest)) latest = t;
  }
  return latest === null ? null : new Date(latest);
}
