import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { z } from 'zod';
import { billingPlanSchema, ERROR_CODES } from '@raseed/shared';
import { PLANS } from '../prisma/seed';
import { resetEnvCache } from '../src/config/env';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';

/**
 * D-064: the landing page's price list is public and has its own throttle bucket, so a
 * shared office IP reading prices cannot spend login attempts and the reverse.
 */
const PUBLIC_LIMIT = 3;
const LOGIN_LIMIT = 2;

const KEYS = ['PUBLIC_RATE_LIMIT', 'PUBLIC_RATE_TTL', 'AUTH_LOGIN_RATE_LIMIT', 'AUTH_LOGIN_RATE_TTL'] as const;

describe('GET /public/plans (D-064)', () => {
  let ctx: TestApp;
  let app: INestApplication;
  const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};

  beforeAll(async () => {
    // One process shared across spec files: put process.env back afterwards.
    for (const key of KEYS) saved[key] = process.env[key];
    process.env.PUBLIC_RATE_LIMIT = String(PUBLIC_LIMIT);
    process.env.PUBLIC_RATE_TTL = '60';
    process.env.AUTH_LOGIN_RATE_LIMIT = String(LOGIN_LIMIT);
    process.env.AUTH_LOGIN_RATE_TTL = '60';
    resetEnvCache();
    ctx = await createTestApp();
    app = ctx.app;
  });

  afterAll(async () => {
    try {
      await ctx.close();
    } finally {
      for (const key of KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      resetEnvCache();
    }
  });

  beforeEach(async () => {
    await resetDb(ctx);
    await resetThrottle(ctx);
  });

  const read = () => request(app.getHttpServer()).get('/public/plans');
  const badLogin = () =>
    request(app.getHttpServer())
      .post('/auth/login')
      .send({ identifier: 'nobody@example.com', password: 'wrong password entirely', deviceId: 'device-a' });

  it('serves the price list without a session', async () => {
    const res = await read();
    expect(res.status).toBe(200);
    const body = z.object({ plans: z.array(billingPlanSchema) }).strict().parse(res.body);
    expect(body.plans.map((p) => p.id)).toEqual(['BASIC', 'PROFESSIONAL', 'ENTERPRISE']);
    const basic = body.plans[0]!;
    expect(basic.monthlyPriceKes).toBe(10000);
    expect(basic.annualPriceKes).toBe(100000);
  });

  // M19 T3 (D-179). Production prices move through `billing:set-price` (plan_prices rows), so this proves the API
  // serves what the seed holds on a fresh database (API = seed), not that production equals the seed. The landing
  // e2e then proves the page shows what the API serves. RED if the endpoint read any other source or dropped or
  // rounded a column: one of these equalities would fail (try BASIC monthlyPriceUsd 75 -> 76 in PLANS).
  it('equals the seeded PLANS on a fresh seed', async () => {
    const body = z.object({ plans: z.array(billingPlanSchema) }).strict().parse((await read()).body);
    expect(body.plans).toHaveLength(PLANS.length);
    for (const seeded of PLANS) {
      const served = body.plans.find((p) => p.id === seeded.id);
      expect(served).toEqual({
        id: seeded.id,
        monthlyPriceKes: seeded.monthlyPriceKes,
        annualPriceKes: seeded.annualPriceKes,
        maxProjects: seeded.maxProjects,
        seatsPerProject: seeded.seatsPerProject,
        extraSeatPriceKes: seeded.extraSeatPriceKes,
        extraProjectPriceKes: seeded.extraProjectPriceKes,
        monthlyPriceUsd: seeded.monthlyPriceUsd,
        annualPriceUsd: seeded.annualPriceUsd,
        extraSeatPriceUsd: seeded.extraSeatPriceUsd,
        extraProjectPriceUsd: seeded.extraProjectPriceUsd,
      });
    }
  });

  it('shows the plan_prices row in effect now: a scheduled price appears on its date, in the same shape (D-117, A2)', async () => {
    const now = new Date('2027-05-01T00:00:00.000Z');
    ctx.clock.set(now);
    await ctx.owner.planPrice.create({
      data: {
        planId: 'BASIC',
        effectiveFrom: new Date(now.getTime() + 1),
        monthlyPriceKes: 11_000,
        annualPriceKes: 110_000,
        extraSeatPriceKes: 2_500,
        extraProjectPriceKes: 5_500,
        monthlyPriceUsd: 85,
        annualPriceUsd: 850,
        extraSeatPriceUsd: 20,
        extraProjectPriceUsd: 45,
        createdBy: 'cli:ops@example.com',
      },
    });
    const before = z.object({ plans: z.array(billingPlanSchema) }).strict().parse((await read()).body);
    expect(before.plans[0]).toMatchObject({ id: 'BASIC', monthlyPriceKes: 10_000, extraSeatPriceKes: 2_000 });
    ctx.clock.set(new Date(now.getTime() + 1));
    const after = z.object({ plans: z.array(billingPlanSchema) }).strict().parse((await read()).body);
    expect(after.plans.map((p) => p.id)).toEqual(['BASIC', 'PROFESSIONAL', 'ENTERPRISE']);
    expect(after.plans[0]).toEqual({
      id: 'BASIC',
      monthlyPriceKes: 11_000,
      annualPriceKes: 110_000,
      maxProjects: 1,
      seatsPerProject: 3,
      extraSeatPriceKes: 2_500,
      extraProjectPriceKes: 5_500,
      monthlyPriceUsd: 85,
      annualPriceUsd: 850,
      extraSeatPriceUsd: 20,
      extraProjectPriceUsd: 45,
    });
  });

  it('throttles on its own bucket', async () => {
    for (let i = 0; i < PUBLIC_LIMIT; i += 1) expect((await read()).status).toBe(200);
    const refused = await read();
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED });
  });

  it('does not spend login attempts', async () => {
    for (let i = 0; i < PUBLIC_LIMIT; i += 1) expect((await read()).status).toBe(200);
    for (let i = 0; i < LOGIN_LIMIT; i += 1) expect((await badLogin()).status).toBe(401);
  });

  it('login does not spend public reads', async () => {
    for (let i = 0; i < LOGIN_LIMIT; i += 1) expect((await badLogin()).status).toBe(401);
    expect((await read()).status).toBe(200);
  });
});
