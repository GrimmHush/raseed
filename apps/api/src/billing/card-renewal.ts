import type { TenantDb } from '../tenancy/tenant.extension';

/**
 * M31 (D-202): how a company's subscription at Paddle ends its period: `CHARGES` when the card is charged for the next
 * one, `FAILED` when that charge was refused and is still owed (D-208), `ENDS` when a cancel is scheduled there, null
 * when it has no live Paddle subscription. It decides which billing emails are true for the company; it grants nothing.
 */
export type CardRenewal = 'CHARGES' | 'FAILED' | 'ENDS' | null;

export async function cardRenewal(db: TenantDb): Promise<CardRenewal> {
  const live = await db.providerSubscription.findMany({ where: { status: { not: 'canceled' } }, select: { status: true, cancelsAt: true } });
  if (live.length === 0) return null;
  const renewing = live.filter((s) => s.cancelsAt === null);
  if (renewing.length === 0) return 'ENDS';
  return renewing.some((s) => s.status === 'past_due') ? 'FAILED' : 'CHARGES';
}
