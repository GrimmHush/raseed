import { PADDLE_PAYMENTS_SHOWN } from '@raseed/shared';
import type { TenantDb } from '../tenancy/tenant.extension';
import { liveSubscription, purchaseFrom, readHoldings, sameHolding } from './paddle-next';
import { PADDLE } from './providers/paddle-events';

/** M31 (D-203): the company's live card subscription and what it has paid, from our own rows. Asks Paddle nothing. */
export async function paddleBilling(db: TenantDb) {
  const live = await liveSubscription(db);
  // The newest transaction has the card now on file; a changed card is a transaction of 0.
  const latest = live && (await db.providerTransactionRecord.findFirst({
    where: { provider: PADDLE, status: 'COMPLETED', subscriptionId: live.subscriptionId },
    orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
    select: { cardType: true, cardLast4: true },
  }));
  const payments = await db.providerTransactionRecord.findMany({
    // A changed card is a transaction of 0 at Paddle, and no payment.
    where: { provider: PADDLE, status: 'COMPLETED', totalMinor: { gt: 0 } },
    orderBy: [{ paidAt: 'desc' }, { id: 'asc' }],
    take: PADDLE_PAYMENTS_SHOWN,
    include: { adjustments: { orderBy: { createdAt: 'asc' }, select: { action: true, status: true, totalMinor: true } } },
  });
  return {
    subscription: live && { status: live.status, nextBilledAt: live.nextBilledAt, cancelsAt: live.cancelsAt, nextInterval: live.nextInterval, next: await nextView(db, live) },
    card: latest?.cardType && latest.cardLast4 ? { type: latest.cardType, last4: latest.cardLast4 } : null,
    // A COMPLETED row holds every one of these (CHECK provider_transactions_completed_shape).
    payments: payments.map((p) => ({
      id: p.id,
      invoiceNumber: p.invoiceNumber,
      origin: p.origin ?? '',
      currency: p.currency ?? '',
      netMinor: p.netMinor ?? 0,
      taxMinor: p.taxMinor ?? 0,
      totalMinor: p.totalMinor ?? 0,
      paidAt: p.paidAt ?? p.createdAt,
      adjustments: p.adjustments,
    })),
  };
}

/** Null when the next payment changes nothing, and once a cancel means there is none. */
async function nextView(db: TenantDb, live: NonNullable<Awaited<ReturnType<typeof liveSubscription>>>) {
  if (live.cancelsAt || (live.nextInterval === null && live.nextChanges === null)) return null;
  const sub = await db.subscription.findFirst({ select: { planId: true, interval: true, extraProjects: true } });
  if (!sub) return null;
  const { now, next } = await readHoldings(db, sub, live);
  if (sameHolding(now, next)) return null;
  const changed = Object.keys(next.seats).filter((id) => next.seats[id] !== now.seats[id]);
  const names = await db.project.findMany({ where: { id: { in: changed } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true } });
  const { extraSeats } = purchaseFrom(next);
  return { planId: next.planId, interval: next.interval, extraProjects: next.extraProjects, extraSeats, seats: names.map((p) => ({ projectId: p.id, name: p.name, extraSeats: next.seats[p.id] ?? 0 })) };
}

/**
 * The card subscription that paid for the current period is over at Paddle and none replaced it, so no cancel is left to
 * undo: nothing would renew. A payment keeps the period it bought, so one paid by hand (also in grace, where it starts at
 * the old end) matches no Paddle payment, and its cancel can be undone.
 */
export async function cardSubscriptionEnded(db: TenantDb, periodStartsAt: Date | null): Promise<boolean> {
  if (!periodStartsAt) return false;
  const rows = await db.providerSubscription.findMany({ where: { provider: PADDLE }, select: { subscriptionId: true, status: true } });
  if (rows.length === 0 || rows.some((s) => s.status !== 'canceled')) return false;
  const paid = await db.providerTransactionRecord.findFirst({
    where: { provider: PADDLE, status: 'COMPLETED', periodStartsAt, subscriptionId: { in: rows.map((s) => s.subscriptionId) } },
    select: { id: true },
  });
  if (paid) return true;
  // A year started by a switch from monthly begins when it was applied, not at its payment's own dates (D-227).
  return (await db.auditLog.count({ where: { action: 'SUBSCRIPTION_PLAN_CHANGED', after: { path: ['periodStartsAt'], equals: periodStartsAt.toISOString() } } })) > 0;
}

/** `paddleBilling` for the platform console, with Paddle's subscription id and why a payment gave no access, and without the card. */
export async function paddleCompanyView(db: TenantDb) {
  const { subscription, payments } = await paddleBilling(db);
  const live = await db.providerSubscription.findFirst({ where: { provider: PADDLE, status: { not: 'canceled' } }, orderBy: { createdAt: 'desc' }, select: { subscriptionId: true } });
  const audits = payments.length
    ? await db.auditLog.findMany({
        where: { action: 'PAYMENT_UNAPPLIED', entity: 'ProviderTransaction', entityId: { in: payments.map((p) => p.id) } },
        select: { entityId: true, after: true },
      })
    : [];
  const unapplied = Object.fromEntries(audits.map((a) => [a.entityId ?? '', String((a.after as { reason?: unknown } | null)?.reason ?? 'UNKNOWN')]));
  return { subscription, payments, subscriptionId: live?.subscriptionId ?? null, unapplied };
}

/**
 * Every subscription that can still charge the company's card, newest first. Includes one we know only from its payment:
 * Paddle's event about the subscription itself can come later, or be lost.
 */
export async function chargingSubscriptions(db: TenantDb): Promise<string[]> {
  const known = await db.providerSubscription.findMany({ where: { provider: PADDLE }, orderBy: { createdAt: 'desc' }, select: { subscriptionId: true, status: true } });
  const paid = await db.providerTransactionRecord.findMany({
    where: { provider: PADDLE, status: 'COMPLETED', subscriptionId: { not: null, notIn: known.map((s) => s.subscriptionId) } },
    distinct: ['subscriptionId'],
    select: { subscriptionId: true },
  });
  return [...known.filter((s) => s.status !== 'canceled').map((s) => s.subscriptionId), ...paid.flatMap((p) => p.subscriptionId ?? [])];
}
