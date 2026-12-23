import { DAY_MS, resolveSubscription } from '@raseed/shared';
import { NOTICE_RETRY_MS, nextPeriodStartFrom, type BillingNoticesService } from '../billing/billing-notices.service';
import { PRICE_NOTICE_MS, type PlanPriceRow } from '../billing/pricing';
import type { SubscriptionService } from '../billing/subscription.service';
import type { PaymentsService } from '../billing/payments.service';
import type { PaymentProviderRegistry } from '../billing/providers/provider.registry';
import { Clock } from '../common/clock';
import { getEnv } from '../config/env';
import type { PrismaService } from '../prisma/prisma.service';
import { tenantStorage } from '../tenancy/tenant-context';
import { BillingSweepJob, dueReminders, priceRowsToNotice } from './billing-sweep';

// M27: the sweep reads the maintenance window from the environment; unset unless a case sets it.
jest.mock('../config/env', () => ({ getEnv: jest.fn(() => ({})) }));

const NOW = new Date('2027-03-10T09:00:00.000Z');
const at = (ms: number) => new Date(NOW.getTime() + ms);
const TODAY = '2027-03-10';

const sub = (s: { status: 'TRIALING' | 'ACTIVE' | 'GRACE' | 'READ_ONLY' | 'CANCELLED'; trialEndsAt?: Date; periodEndsAt?: Date; graceEndsAt?: Date; cancelsAt?: Date }) => ({
  status: s.status,
  trialEndsAt: s.trialEndsAt ?? null,
  periodEndsAt: s.periodEndsAt ?? null,
  graceEndsAt: s.graceEndsAt ?? null,
  cancelsAt: s.cancelsAt ?? null,
});

/** M15 (O6, D-125): which capped reminder is due, at its exact-millisecond edges (D-048). */
describe('dueReminders', () => {
  const kinds = (s: Parameters<typeof sub>[0]) => dueReminders(sub(s), NOW, TODAY).map((d) => d.kind);

  it('TRIAL_ENDING while the trial ends in (0, 2 days], keyed by the trial end', () => {
    expect(dueReminders(sub({ status: 'TRIALING', trialEndsAt: at(2 * DAY_MS) }), NOW, TODAY)).toEqual([
      { kind: 'TRIAL_ENDING', key: at(2 * DAY_MS).toISOString() },
    ]);
    expect(kinds({ status: 'TRIALING', trialEndsAt: at(1) })).toEqual(['TRIAL_ENDING']);
    expect(kinds({ status: 'TRIALING', trialEndsAt: at(2 * DAY_MS + 1) })).toEqual([]);
    // At the trial end the effective status is READ_ONLY already; a stored TRIALING past it is not "ending".
    expect(kinds({ status: 'TRIALING', trialEndsAt: NOW })).toEqual([]);
  });

  it('RENEWAL_DUE_7 in (1 d, 7 d], RENEWAL_DUE_1 in (0, 1 d], keyed by the period end', () => {
    expect(kinds({ status: 'ACTIVE', periodEndsAt: at(7 * DAY_MS) })).toEqual(['RENEWAL_DUE_7']);
    expect(kinds({ status: 'ACTIVE', periodEndsAt: at(7 * DAY_MS + 1) })).toEqual([]);
    expect(kinds({ status: 'ACTIVE', periodEndsAt: at(DAY_MS + 1) })).toEqual(['RENEWAL_DUE_7']);
    expect(dueReminders(sub({ status: 'ACTIVE', periodEndsAt: at(DAY_MS) }), NOW, TODAY)).toEqual([
      { kind: 'RENEWAL_DUE_1', key: at(DAY_MS).toISOString() },
    ]);
    expect(kinds({ status: 'ACTIVE', periodEndsAt: at(1) })).toEqual(['RENEWAL_DUE_1']);
  });

  it('M17-q: no renewal reminder at 7 or 1 days while a cancel is scheduled', () => {
    for (const end of [at(7 * DAY_MS), at(DAY_MS), at(1)]) {
      expect(kinds({ status: 'ACTIVE', periodEndsAt: end, cancelsAt: end })).toEqual([]);
      expect(kinds({ status: 'ACTIVE', periodEndsAt: end })).not.toEqual([]);
    }
  });

  it('GRACE_DAY every day of grace, keyed by the company-zone day', () => {
    expect(dueReminders(sub({ status: 'GRACE', periodEndsAt: at(-DAY_MS), graceEndsAt: at(4 * DAY_MS) }), NOW, TODAY)).toEqual([
      { kind: 'GRACE_DAY', key: TODAY },
    ]);
  });

  it('READ_ONLY for 3 days after it was entered: at the grace end, or at the trial end after a trial', () => {
    expect(dueReminders(sub({ status: 'READ_ONLY', graceEndsAt: at(-1) }), NOW, TODAY)).toEqual([{ kind: 'READ_ONLY', key: at(-1).toISOString() }]);
    expect(kinds({ status: 'READ_ONLY', graceEndsAt: at(-3 * DAY_MS + 1) })).toEqual(['READ_ONLY']);
    expect(kinds({ status: 'READ_ONLY', graceEndsAt: at(-3 * DAY_MS) })).toEqual([]);
    // A trial that ran out has no grace end (D-048): the trial end is when it went read-only.
    expect(dueReminders(sub({ status: 'READ_ONLY', trialEndsAt: at(-DAY_MS) }), NOW, TODAY)).toEqual([
      { kind: 'READ_ONLY', key: at(-DAY_MS).toISOString() },
    ]);
    expect(kinds({ status: 'READ_ONLY' })).toEqual([]);
  });

  it('nothing for a cancelled company', () => {
    expect(kinds({ status: 'CANCELLED', periodEndsAt: at(DAY_MS), graceEndsAt: at(-1) })).toEqual([]);
  });
});

const BORN = new Date('2026-10-01T00:00:00.000Z');
const row = (id: string, effectiveFrom: Date, monthly: number, createdAt = new Date(BORN.getTime() + DAY_MS)): PlanPriceRow => ({
  id,
  planId: 'BASIC',
  effectiveFrom,
  createdAt,
  monthlyPriceKes: monthly,
  annualPriceKes: monthly * 10,
  extraSeatPriceKes: 2_000,
  extraProjectPriceKes: 5_000,
  monthlyPriceUsd: 90,
  annualPriceUsd: 900,
  extraSeatPriceUsd: 15,
  extraProjectPriceUsd: 40,
});
const BASE = row('base', new Date(0), 10_000, new Date(0));
const company = { createdAt: BORN };
const ids = (rows: PlanPriceRow[]) => rows.map((r) => r.id);

/** O4/A4 (D-125): which price rows need a PRICE_CHANGE notice, judged against the company's own price. */
describe('priceRowsToNotice', () => {
  it('a future rise needs a notice; a future decrease does not', () => {
    expect(ids(priceRowsToNotice([BASE, row('up', at(40 * DAY_MS), 12_000)], company, new Map(), NOW))).toEqual(['up']);
    expect(ids(priceRowsToNotice([BASE, row('down', at(40 * DAY_MS), 9_000)], company, new Map(), NOW))).toEqual([]);
  });

  it('a seat-price rise alone is a rise (any KES column)', () => {
    const seat = { ...row('seat', at(40 * DAY_MS), 10_000), extraSeatPriceKes: 2_500 };
    expect(ids(priceRowsToNotice([BASE, seat], company, new Map(), NOW))).toEqual(['seat']);
  });

  it('10k → 12k (unsent) → 11k, both future and 40 days apart (not via the CLI, which refuses a second future row): the 11k row raises THIS company price too, so both need a notice', () => {
    const up = row('up', at(40 * DAY_MS), 12_000);
    const back = row('back', at(80 * DAY_MS), 11_000);
    expect(ids(priceRowsToNotice([BASE, up, back], company, new Map(), NOW))).toEqual(['up', 'back']);
  });

  it('10k → 12k (noticed, reaches the company before 11k) → 11k: the 11k row is a decrease, no notice', () => {
    const up = row('up', at(40 * DAY_MS), 12_000);
    const back = row('back', at(80 * DAY_MS), 11_000);
    const sent = new Map([['up', NOW]]);
    expect(ids(priceRowsToNotice([BASE, up, back], company, sent, NOW))).toEqual([]);
  });

  it('a row already noticed needs none', () => {
    const up = row('up', at(40 * DAY_MS), 12_000);
    expect(ids(priceRowsToNotice([BASE, up], company, new Map([['up', at(-DAY_MS)]]), NOW))).toEqual([]);
  });

  it('FR-I1: a company created after the rise was written but before it takes effect is noticed (it saw the old price)', () => {
    const up = row('up', at(40 * DAY_MS), 12_000);
    expect(up.createdAt.getTime()).toBeLessThan(NOW.getTime());
    expect(ids(priceRowsToNotice([BASE, up], { createdAt: at(-1) }, new Map(), NOW))).toEqual(['up']);
    expect(ids(priceRowsToNotice([BASE, up], { createdAt: at(40 * DAY_MS - 1) }, new Map(), NOW))).toEqual(['up']);
  });

  it('N1: a rise back-dated by a raw insert (effectiveFrom 2001, createdAt now) is noticed to every company older than the insert', () => {
    const back = row('back', new Date('2001-01-01T00:00:00.000Z'), 12_000, NOW);
    expect(ids(priceRowsToNotice([BASE, back], company, new Map(), NOW))).toEqual(['back']);
    expect(ids(priceRowsToNotice([BASE, back], { createdAt: at(-1) }, new Map(), NOW))).toEqual(['back']);
    // Created at the insert or later: signed up on the new price.
    expect(ids(priceRowsToNotice([BASE, back], { createdAt: NOW }, new Map(), NOW))).toEqual([]);
  });

  it('a company created at or after the rise took effect needs no notice: it signed up on the new price', () => {
    const up = row('up', at(-DAY_MS), 12_000);
    expect(ids(priceRowsToNotice([BASE, up], { createdAt: at(-DAY_MS) }, new Map(), NOW))).toEqual([]);
    expect(ids(priceRowsToNotice([BASE, up], { createdAt: at(-1) }, new Map(), NOW))).toEqual([]);
  });

  it('a past unsent 12k superseded by an 11k dated under 30 days ahead: only the 11k row is noticed (fix round 1)', () => {
    const up = row('up', at(-DAY_MS), 12_000);
    const back = row('back', at(29 * DAY_MS), 11_000);
    expect(ids(priceRowsToNotice([BASE, up, back], company, new Map(), NOW))).toEqual(['back']);
    // Exactly at now + 30 d the 11k row still supersedes it (≤).
    const edge = row('edge', at(PRICE_NOTICE_MS), 11_000);
    expect(ids(priceRowsToNotice([BASE, up, edge], company, new Map(), NOW))).toEqual(['edge']);
  });

  it('a past unsent 12k with an 11k dated 30 days + 1 ms or more ahead: both are noticed (the 12k prices a charge first)', () => {
    const up = row('up', at(-DAY_MS), 12_000);
    const back = row('back', at(PRICE_NOTICE_MS + 1), 11_000);
    expect(ids(priceRowsToNotice([BASE, up, back], company, new Map(), NOW))).toEqual(['up', 'back']);
  });

  it('a future rise followed by another row before it could reach the company is not noticed', () => {
    // 12k on day 10 (reaches day 30 at the earliest), 11k on day 20: the 12k never prices a charge.
    const up = row('up', at(10 * DAY_MS), 12_000);
    const back = row('back', at(20 * DAY_MS), 11_000);
    expect(ids(priceRowsToNotice([BASE, up, back], company, new Map(), NOW))).toEqual(['back']);
  });

  it('a past rise that never reached the company for want of a notice gets one; a reached one does not', () => {
    const up = row('up', at(-DAY_MS), 12_000);
    expect(ids(priceRowsToNotice([BASE, up], company, new Map(), NOW))).toEqual(['up']);
    // Reached: noticed long enough ago.
    expect(ids(priceRowsToNotice([BASE, up], company, new Map([['up', at(-PRICE_NOTICE_MS - DAY_MS)]]), NOW))).toEqual([]);
    // Only the plan's current row: an older past rise superseded by a later past row is not noticed.
    const later = row('later', at(-1), 9_000);
    expect(ids(priceRowsToNotice([BASE, up, later], company, new Map(), NOW))).toEqual([]);
  });
});

/** O5: the "reaches you on" day of a price notice is the first period start on or after the row's date. */
describe('nextPeriodStartFrom', () => {
  const from = new Date('2027-04-20T00:00:00.000Z');
  it('an active monthly period renews at its end and every month after', () => {
    expect(nextPeriodStartFrom({ interval: 'MONTHLY', status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date('2027-03-15T09:00:00.000Z') }, from)).toEqual(
      new Date('2027-05-15T09:00:00.000Z'),
    );
  });
  it('an annual subscriber keeps its price to its period end', () => {
    expect(nextPeriodStartFrom({ interval: 'ANNUAL', status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date('2027-12-01T00:00:00.000Z') }, from)).toEqual(
      new Date('2027-12-01T00:00:00.000Z'),
    );
  });
  it('a trial: the trial end when later, else the date itself; read-only: the date itself', () => {
    const late = new Date('2027-04-25T00:00:00.000Z');
    expect(nextPeriodStartFrom({ interval: 'MONTHLY', status: 'TRIALING', trialEndsAt: late, periodEndsAt: null }, from)).toEqual(late);
    expect(nextPeriodStartFrom({ interval: 'MONTHLY', status: 'TRIALING', trialEndsAt: new Date('2027-04-01T00:00:00.000Z'), periodEndsAt: null }, from)).toEqual(from);
    expect(nextPeriodStartFrom({ interval: 'MONTHLY', status: 'READ_ONLY', trialEndsAt: null, periodEndsAt: new Date('2027-03-01T00:00:00.000Z') }, from)).toEqual(from);
  });
});

/**
 * M18 T3 (audit-carry B1; owner ruling 2026-12-17, D-166): `runCompany` reserves the PRICE_CHANGE notice, and retries
 * an unsent one, for a company with a scheduled cancel exactly as for one without: holding it would let a renewal paid
 * during the cancel keep the old price for its whole period. Stubbed database, real job.
 */
describe('BillingSweepJob.runCompany: a scheduled cancel still gets its price notice (B1, owner ruling)', () => {
  const RISE = row('rise', at(40 * DAY_MS), 12_000);
  const HELD = { id: 'unsent-notice', kind: 'PRICE_CHANGE', key: RISE.id, planPriceId: RISE.id };
  const clock = new (class extends Clock {
    override now() {
      return NOW;
    }
  })();

  async function run(cancelsAt: Date | null) {
    // ACTIVE with 20 days left: no renewal reminder is due either way, so every reservation is a price notice.
    const stored = { id: 's-1', planId: 'BASIC', interval: 'MONTHLY', status: 'ACTIVE' as const, trialEndsAt: null, periodEndsAt: at(20 * DAY_MS), graceEndsAt: null, cancelsAt };
    const current = { ...stored, ...resolveSubscription(stored, NOW) };
    const db = {
      company: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Africa/Nairobi', createdAt: BORN }) },
      providerSubscription: { findMany: jest.fn(async () => []) },
      planPrice: { findMany: jest.fn().mockResolvedValue([BASE, RISE]) },
      // sentPriceNotices (sentAt not null): none sent; the stale pick-up: the held notice, reserved over an hour ago.
      billingNotice: {
        findMany: jest.fn().mockImplementation(({ where }: { where: { sentAt: unknown } }) =>
          Promise.resolve(where.sentAt === null ? [{ ...HELD, reservedAt: new Date(NOW.getTime() - NOTICE_RETRY_MS - 1) }] : []),
        ),
      },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
      paymentAttemptOutcome: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const reserve = jest.fn().mockResolvedValue(null); // the held row already holds the key: ON CONFLICT reserves nothing
    const deliver = jest.fn().mockResolvedValue(new Map());
    const job = new BillingSweepJob(
      { db } as unknown as PrismaService,
      clock,
      { current: async () => current } as unknown as SubscriptionService,
      { reserve, deliver } as unknown as BillingNoticesService,
      { active: () => null } as unknown as PaymentProviderRegistry,
      { recordOutcome: jest.fn() } as unknown as PaymentsService,
    );
    const result = await tenantStorage.run({ companyId: 'c-1', requestId: 'req-1' } as never, () => job.runCompany('c-1', {} as never));
    await result.afterCommit?.();
    return { reserve, deliver, result };
  }

  it.each([
    ['scheduled', at(20 * DAY_MS)],
    ['not scheduled', null],
  ])('%s: the rise is reserved and the unsent notice is retried', async (_label, cancelsAt) => {
    const { reserve, deliver } = await run(cancelsAt);
    expect(reserve).toHaveBeenCalledWith({ kind: 'PRICE_CHANGE', key: RISE.id, capDay: null, planPriceId: RISE.id });
    expect(deliver).toHaveBeenCalledWith('c-1', [HELD.id], 'req-1');
  });
});

/**
 * M27 (D-198, plan rulings 4, 5 and 14): the sweep reserves one MAINTENANCE notice per announced window while it is
 * ahead, none for a cancelled company; `prepare` reads the provider's failed references and a list that cannot be read
 * is an empty one. Stubbed database, real job.
 */
describe('BillingSweepJob: the maintenance notice and the provider list (M27)', () => {
  const clock = new (class extends Clock {
    override now() {
      return NOW;
    }
  })();
  const WINDOW_ENV = { MAINTENANCE_STARTS_AT: '2027-03-11T21:00:00+03:00', MAINTENANCE_ENDS_AT: '2027-03-11T23:00:00+03:00' };

  function job(status: 'ACTIVE' | 'CANCELLED', provider: unknown = null) {
    const current = { id: 's-1', planId: 'BASIC', interval: 'MONTHLY', status, trialEndsAt: null, periodEndsAt: at(20 * DAY_MS), graceEndsAt: null, cancelsAt: null };
    const db = {
      company: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Africa/Nairobi', createdAt: NOW }) },
      providerSubscription: { findMany: jest.fn(async () => []) },
      planPrice: { findMany: jest.fn().mockResolvedValue([]) },
      billingNotice: { findMany: jest.fn().mockResolvedValue([]) },
      payment: { findMany: jest.fn().mockResolvedValue([]) },
      paymentAttemptOutcome: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const reserve = jest.fn().mockResolvedValue('n-1');
    const sweep = new BillingSweepJob(
      { db } as unknown as PrismaService,
      clock,
      { current: async () => current } as unknown as SubscriptionService,
      { reserve, deliver: jest.fn().mockResolvedValue(new Map()) } as unknown as BillingNoticesService,
      { active: () => provider } as unknown as PaymentProviderRegistry,
      { recordOutcome: jest.fn() } as unknown as PaymentsService,
    );
    const run = () => tenantStorage.run({ companyId: 'c-1', requestId: 'req-1' } as never, () => sweep.runCompany('c-1', { failed: new Map() } as never));
    return { sweep, reserve, run };
  }

  it('reserves the window keyed by both instants while it is ahead', async () => {
    (getEnv as jest.Mock).mockReturnValue(WINDOW_ENV);
    const { reserve, run } = job('ACTIVE');
    await run();
    expect(reserve).toHaveBeenCalledWith({ kind: 'MAINTENANCE', key: '2027-03-11T18:00:00.000Z/2027-03-11T20:00:00.000Z', capDay: null });
  });

  it('reserves nothing for a cancelled company, nor with no window set', async () => {
    (getEnv as jest.Mock).mockReturnValue(WINDOW_ENV);
    const cancelled = job('CANCELLED');
    await cancelled.run();
    expect(cancelled.reserve).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'MAINTENANCE' }));
    (getEnv as jest.Mock).mockReturnValue({});
    const unset = job('ACTIVE');
    await unset.run();
    expect(unset.reserve).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'MAINTENANCE' }));
  });

  it('prepare keeps the failed references, and a list that throws reads as none', async () => {
    const listed = { listTransactions: jest.fn().mockResolvedValue([{ reference: 'rsd_a_1', status: 'FAILED', amountKes: 1, currency: 'KES', paidAt: null, reason: 'Declined' }]) };
    expect((await job('ACTIVE', listed).sweep.prepare()).failed).toEqual(new Map([['rsd_a_1', 'Declined']]));
    const broken = { listTransactions: jest.fn().mockRejectedValue(new Error('down')) };
    expect((await job('ACTIVE', broken).sweep.prepare()).failed).toEqual(new Map());
    expect((await job('ACTIVE', null).sweep.prepare()).failed).toEqual(new Map());
  });
});

describe('dueReminders for a company Paddle charges (M31, D-202)', () => {
  const now = new Date('2027-03-01T08:00:00Z');
  const base = { trialEndsAt: null, periodEndsAt: null, graceEndsAt: null, cancelsAt: null };
  const kinds = (sub: Partial<Parameters<typeof dueReminders>[0]> & Pick<Parameters<typeof dueReminders>[0], 'status'>, renewal: 'CHARGES' | 'FAILED' | 'ENDS' | null) =>
    dueReminders({ ...base, ...sub }, now, '2027-03-01', renewal).map((d) => d.kind);
  const inHours = (h: number) => new Date(now.getTime() + h * 3_600_000);

  it('keeps the 7-day notice and the read-only one, and drops what Paddle says itself', () => {
    expect(kinds({ status: 'ACTIVE', periodEndsAt: inHours(100) }, 'CHARGES')).toEqual(['RENEWAL_DUE_7']);
    expect(kinds({ status: 'ACTIVE', periodEndsAt: inHours(10) }, 'CHARGES')).toEqual([]);
    expect(kinds({ status: 'GRACE' }, 'CHARGES')).toEqual([]);
    expect(kinds({ status: 'READ_ONLY', graceEndsAt: inHours(-1) }, 'CHARGES')).toEqual(['READ_ONLY']);
  });

  it('D-208: a failed charge is one reminder per grace period, keyed by its end; READ_ONLY still follows', () => {
    const graceEndsAt = inHours(100);
    const due = (now2: Date, today: string) => dueReminders({ ...base, status: 'GRACE', graceEndsAt }, now2, today, 'FAILED');
    expect(due(now, '2027-03-01')).toEqual([{ kind: 'GRACE_DAY', key: graceEndsAt.toISOString() }]);
    expect(due(inHours(24), '2027-03-02')).toEqual(due(now, '2027-03-01'));
    expect(kinds({ status: 'READ_ONLY', graceEndsAt: inHours(-1) }, 'FAILED')).toEqual(['READ_ONLY']);
    // Still inside the paid time: nothing that says the card will be charged.
    expect(kinds({ status: 'ACTIVE', periodEndsAt: inHours(100) }, 'FAILED')).toEqual([]);
    expect(kinds({ status: 'ACTIVE', periodEndsAt: inHours(10) }, 'FAILED')).toEqual([]);
  });

  it('says nothing of a renewal that will not happen, and changes nothing without Paddle', () => {
    expect(kinds({ status: 'ACTIVE', periodEndsAt: inHours(100) }, 'ENDS')).toEqual([]);
    expect(kinds({ status: 'ACTIVE', periodEndsAt: inHours(10) }, null)).toEqual(['RENEWAL_DUE_1']);
    expect(kinds({ status: 'GRACE' }, null)).toEqual(['GRACE_DAY']);
  });
});
