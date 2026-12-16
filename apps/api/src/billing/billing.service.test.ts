import type { AuditService } from '../audit/audit.service';
import type { Clock } from '../common/clock';
import type { EntitlementsService } from '../entitlements/entitlements.service';
import type { PrismaService } from '../prisma/prisma.service';
import { BillingService } from './billing.service';
import type { PlanPricesService } from './plan-prices.service';
import type { BillingNoticesService } from './billing-notices.service';
import type { CurrentSubscription, SubscriptionService } from './subscription.service';

const NOW = new Date('2026-12-10T09:00:00.000Z');

function sub(status: CurrentSubscription['status']): CurrentSubscription {
  return {
    id: 'sub-1',
    planId: 'BASIC',
    interval: 'MONTHLY',
    status,
    trialEndsAt: null,
    periodEndsAt: null,
    periodStartsAt: null,
    earlierPeriodStarts: [] as Date[],
    graceEndsAt: null,
    cancelledAt: null,
    cancelsAt: null,
    exportUsed: false,
    exportRequestedAt: null,
    extraProjects: 0,
    daysLeft: null,
  } as CurrentSubscription;
}

/**
 * I4 (final review): every billing write resolves the subscription BEFORE it takes the company lock, then
 * re-reads it under the lock. `current()` may write the subscription row through (and take its row lock);
 * doing that while holding the company lock inverts the documented order (subscription row, then company)
 * that `applyPayment` and the read-only gate keep, and the two can deadlock.
 */
describe('BillingService lock order', () => {
  function build(status: CurrentSubscription['status']) {
    const calls: string[] = [];
    const entitlements = { lockCompany: jest.fn(async () => { calls.push('lockCompany'); }) } as unknown as EntitlementsService;
    const subscriptions = { current: jest.fn(async () => { calls.push('current'); return sub(status); }) } as unknown as SubscriptionService;
    const clock = { now: () => NOW } as Clock;
    const service = new BillingService({} as PrismaService, clock, {} as AuditService, entitlements, subscriptions, {} as PlanPricesService, {} as BillingNoticesService);
    return { service, calls };
  }

  it('cancel: current, then the company lock, then current again', async () => {
    const { service, calls } = build('CANCELLED');
    await expect(service.cancel()).rejects.toMatchObject({ code: 'BILLING_ACTION_UNAVAILABLE' });
    expect(calls).toEqual(['current', 'lockCompany', 'current']);
  });

  it('requestExport: current, then the company lock, then current again', async () => {
    const { service, calls } = build('ACTIVE');
    await expect(service.requestExport()).rejects.toMatchObject({ code: 'BILLING_ACTION_UNAVAILABLE' });
    expect(calls).toEqual(['current', 'lockCompany', 'current']);
  });

  it('changePlan: current, then the company lock, then current again', async () => {
    const { service, calls } = build('GRACE');
    await expect(service.changePlan({ planId: 'PROFESSIONAL' })).rejects.toMatchObject({ code: 'SUBSCRIPTION_RENEWAL_DUE' });
    expect(calls).toEqual(['current', 'lockCompany', 'current']);
  });
});
