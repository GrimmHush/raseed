import { ERROR_CODES } from '@raseed/shared';
import type { PrismaService } from '../prisma/prisma.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import type { TenantDb } from '../tenancy/tenant.extension';
import { PlanPricesService } from './plan-prices.service';
import type { PlanPriceRow } from './pricing';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const EPOCH = new Date('1970-01-01T00:00:00.000Z');

const row = (id: string, planId: string, effectiveFrom: string, createdAt: string, monthly: number): PlanPriceRow & { createdBy: string } => ({
  id,
  planId,
  effectiveFrom: new Date(effectiveFrom),
  createdAt: new Date(createdAt),
  createdBy: 'test',
  monthlyPriceKes: monthly,
  annualPriceKes: monthly * 10,
  extraSeatPriceKes: 2_000,
  extraProjectPriceKes: 5_000,
  monthlyPriceUsd: 75,
  annualPriceUsd: 750,
  extraSeatPriceUsd: 15,
  extraProjectPriceUsd: 40,
});

const ROWS = [
  row('basic-0', 'BASIC', EPOCH.toISOString(), '2026-01-01T00:00:00.000Z', 10_000),
  row('basic-rise', 'BASIC', '2027-01-15T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 12_000),
  row('pro-0', 'PROFESSIONAL', EPOCH.toISOString(), '2026-01-01T00:00:00.000Z', 18_000),
];

interface Notice {
  kind: string;
  planPriceId: string | null;
  sentAt: Date | null;
}

/** Just enough of the tenant client: plan_prices filtered by planId, the company row, and the notice filter priceAt asks for. */
function fakeDb(notices: Notice[], companyCreatedAt = new Date('2026-06-01T00:00:00.000Z')) {
  return {
    planPrice: {
      findMany: jest.fn(async (args: { where: { planId?: { in: string[] } } }) =>
        ROWS.filter((r) => !args.where.planId || args.where.planId.in.includes(r.planId)),
      ),
    },
    company: { findFirst: jest.fn(async () => ({ createdAt: companyCreatedAt })) },
    billingNotice: {
      findMany: jest.fn(async (args: { where: { kind: string; sentAt: { not: null }; planPriceId: { in: string[] } } }) =>
        notices.filter(
          (n) =>
            n.kind === args.where.kind &&
            (args.where.sentAt?.not === null ? n.sentAt !== null : true) &&
            n.planPriceId !== null &&
            args.where.planPriceId.in.includes(n.planPriceId),
        ),
      ),
    },
  };
}

function inTenant<T>(db: unknown, fn: () => Promise<T>): Promise<T> {
  const ctx: TenantContext = { companyId: COMPANY, userId: null, role: null, homeProjectId: null, db: db as TenantDb };
  return tenantStorage.run(ctx, fn);
}

describe('PlanPricesService (M15, D-117)', () => {
  const at = (iso: string) => new Date(iso);

  it('priceAt needs a tenant context: the notice rule is per company', async () => {
    const service = new PlanPricesService({} as PrismaService);
    await expect(service.priceAt('BASIC', 'MONTHLY', at('2027-02-01T00:00:00.000Z'))).rejects.toMatchObject({
      response: { code: ERROR_CODES.TENANT_CONTEXT_MISSING },
    });
  });

  it('priceAt slides a rise to 30 days after the SENT notice, and says when it reached the company', async () => {
    const service = new PlanPricesService({} as PrismaService);
    const db = fakeDb([{ kind: 'PRICE_CHANGE', planPriceId: 'basic-rise', sentAt: at('2027-01-01T00:00:00.000Z') }]);
    const before = await inTenant(db, () => service.priceAt('BASIC', 'MONTHLY', at('2027-01-30T23:59:59.999Z')));
    expect(before).toMatchObject({ priceId: 'basic-0', monthlyPriceKes: 10_000, effectiveForCompanyFrom: EPOCH });
    const after = await inTenant(db, () => service.priceAt('BASIC', 'MONTHLY', at('2027-01-31T00:00:00.000Z')));
    expect(after).toMatchObject({
      priceId: 'basic-rise',
      monthlyPriceKes: 12_000,
      annualPriceKes: 120_000,
      monthlyPriceUsd: 75,
      effectiveFrom: at('2027-01-15T00:00:00.000Z'),
      effectiveForCompanyFrom: at('2027-01-31T00:00:00.000Z'),
    });
  });

  it('a notice reserved but never sent does not start the 30 days', async () => {
    const service = new PlanPricesService({} as PrismaService);
    const db = fakeDb([{ kind: 'PRICE_CHANGE', planPriceId: 'basic-rise', sentAt: null }]);
    const prices = await inTenant(db, () => service.priceAt('BASIC', 'MONTHLY', at('2030-01-01T00:00:00.000Z')));
    expect(prices.priceId).toBe('basic-0');
  });

  it('a company that signed up once the rise took effect pays it from its effectiveFrom', async () => {
    const service = new PlanPricesService({} as PrismaService);
    const db = fakeDb([], at('2027-01-15T00:00:00.000Z'));
    const prices = await inTenant(db, () => service.priceAt('BASIC', 'ANNUAL', at('2027-01-15T00:00:00.000Z')));
    expect(prices).toMatchObject({ priceId: 'basic-rise', effectiveForCompanyFrom: at('2027-01-15T00:00:00.000Z') });
  });

  it('FR-I1: a company that signed up after the rise was written but before it took effect keeps the old price until noticed', async () => {
    const service = new PlanPricesService({} as PrismaService);
    const db = fakeDb([], at('2026-12-05T00:00:00.000Z'));
    const prices = await inTenant(db, () => service.priceAt('BASIC', 'ANNUAL', at('2027-01-15T00:00:00.000Z')));
    expect(prices.priceId).toBe('basic-0');
  });

  it('an unknown plan is NOT_FOUND', async () => {
    const service = new PlanPricesService({} as PrismaService);
    await expect(inTenant(fakeDb([]), () => service.priceAt('GOLD', 'MONTHLY', at('2027-01-01T00:00:00.000Z')))).rejects.toMatchObject({
      response: { code: ERROR_CODES.NOT_FOUND },
    });
  });

  it('companyPricesAt prices every plan at once', async () => {
    const service = new PlanPricesService({} as PrismaService);
    const all = await inTenant(fakeDb([]), () => service.companyPricesAt(at('2027-02-01T00:00:00.000Z')));
    expect([...all.keys()].sort()).toEqual(['BASIC', 'PROFESSIONAL']);
    // No notice was sent to this (older) company, so the rise has not reached it.
    expect(all.get('BASIC')?.priceId).toBe('basic-0');
  });

  it('publicPricesAt is the latest row at or before the date per plan, with no notice rule', async () => {
    const findMany = jest.fn(async (args: { where: { effectiveFrom: { lte: Date } } }) =>
      ROWS.filter((r) => r.effectiveFrom.getTime() <= args.where.effectiveFrom.lte.getTime()).sort(
        (a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime(),
      ),
    );
    const service = new PlanPricesService({ raw: { planPrice: { findMany } } } as unknown as PrismaService);
    const before = await service.publicPricesAt(at('2027-01-14T23:59:59.999Z'));
    expect(before.get('BASIC')?.monthlyPriceKes).toBe(10_000);
    const after = await service.publicPricesAt(at('2027-01-15T00:00:00.000Z'));
    expect(after.get('BASIC')).toMatchObject({ priceId: 'basic-rise', monthlyPriceKes: 12_000, effectiveForCompanyFrom: at('2027-01-15T00:00:00.000Z') });
    expect(after.get('PROFESSIONAL')?.monthlyPriceKes).toBe(18_000);
  });

  it('publicPlans (GET /public/plans, moved from the controller in M18 T5) lists the plans rows at the public prices, cheapest first, and leaves out a plan with no price', async () => {
    const plan = (id: string, maxProjects: number) => ({ id, maxProjects, seatsPerProject: 5 });
    const planFindMany = jest.fn(async () => [plan('PROFESSIONAL', 5), plan('BASIC', 1), plan('ENTERPRISE', 20)]);
    const priceFindMany = jest.fn(async (args: { where: { effectiveFrom: { lte: Date } } }) =>
      ROWS.filter((r) => r.effectiveFrom.getTime() <= args.where.effectiveFrom.lte.getTime()).sort(
        (a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime(),
      ),
    );
    const service = new PlanPricesService({ raw: { plan: { findMany: planFindMany }, planPrice: { findMany: priceFindMany } } } as unknown as PrismaService);
    const plans = await service.publicPlans(at('2027-01-15T00:00:00.000Z'));
    expect(plans.map((p) => [p.id, p.monthlyPriceKes, p.maxProjects])).toEqual([
      ['BASIC', 12_000, 1],
      ['PROFESSIONAL', 18_000, 5],
    ]);
    expect(priceFindMany.mock.calls[0]?.[0]).toMatchObject({ where: { effectiveFrom: { lte: at('2027-01-15T00:00:00.000Z') } } });
  });
});
