import type { TenantDb } from '../tenancy/tenant.extension';

/**
 * M31 (D-202): how a company's subscription at Paddle ends its period: `CHARGES` when the card is charged for the next
 * one, `ENDS` when a cancel is scheduled there, null when it has no live Paddle subscription. It decides which billing
 * emails are true for the company; it grants nothing.
 */
export type CardRenewal = 'CHARGES' | 'ENDS' | null;

export async function cardRenewal(db: TenantDb): Promise<CardRenewal> {
  const live = await db.providerSubscription.findMany({ where: { status: { not: 'canceled' } }, select: { cancelsAt: true } });
  if (live.length === 0) return null;
  return live.some((s) => s.cancelsAt === null) ? 'CHARGES' : 'ENDS';
}
