import { PADDLE_PAYMENTS_SHOWN } from '@raseed/shared';
import type { TenantDb } from '../tenancy/tenant.extension';
import { PADDLE } from './providers/paddle-events';

/** M31 (D-203): the company's live card subscription and what it has paid, from our own rows. Asks Paddle nothing. */
export async function paddleBilling(db: TenantDb) {
  const live = await db.providerSubscription.findFirst({
    where: { provider: PADDLE, status: { not: 'canceled' } },
    orderBy: { createdAt: 'desc' },
    select: { status: true, nextBilledAt: true, cancelsAt: true },
  });
  const payments = await db.providerTransactionRecord.findMany({
    where: { provider: PADDLE, status: 'COMPLETED' },
    orderBy: [{ paidAt: 'desc' }, { id: 'asc' }],
    take: PADDLE_PAYMENTS_SHOWN,
    include: { adjustments: { orderBy: { createdAt: 'asc' }, select: { action: true, status: true, totalMinor: true } } },
  });
  return {
    subscription: live,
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

/** The same for the platform console, with Paddle's subscription id and why a payment gave no access. */
export async function paddleCompanyView(db: TenantDb) {
  const billing = await paddleBilling(db);
  const live = await db.providerSubscription.findFirst({ where: { provider: PADDLE, status: { not: 'canceled' } }, orderBy: { createdAt: 'desc' }, select: { subscriptionId: true } });
  const audits = billing.payments.length
    ? await db.auditLog.findMany({
        where: { action: 'PAYMENT_UNAPPLIED', entity: 'ProviderTransaction', entityId: { in: billing.payments.map((p) => p.id) } },
        select: { entityId: true, after: true },
      })
    : [];
  const unapplied = Object.fromEntries(audits.map((a) => [a.entityId ?? '', String((a.after as { reason?: unknown } | null)?.reason ?? 'UNKNOWN')]));
  return { ...billing, subscriptionId: live?.subscriptionId ?? null, unapplied };
}
