import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createTestApp, resetDb, type TestApp } from '../helpers/app';
import { forgeAccess } from '../helpers/tenants';
import { buildLargeTenant, type LargeTenant } from './large-tenant';

/**
 * M17 Task 14 (audit 11n): a report at the 5,000-row cap (D-030), rendered as a PDF and timed.
 * Opt-in: `pnpm --filter @raseed/api test:perf`; not part of `test:e2e` or CI (the timings of a shared
 * runner mean nothing). It PRINTS its number:
 *
 *   PERF report-pdf-5000=...ms     (STOCK_ON_HAND of one project, 5,000 item rows, budget 20,000 ms)
 *
 * The budget is the PDF budget (20 s); the test's own timeout sits above it so a slow render fails on
 * the assertion with the measured time, not on a bare timeout.
 */

const ROWS = 5_000;
const PDF_BUDGET_MS = 20_000;

const log = (line: string) => process.stdout.write(`${line}\n`);

describe('performance: report PDF at the row cap', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let large: LargeTenant;
  let token: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
    await resetDb(ctx);
    // One project, one ledger per item: 5,000 item rows in STOCK_ON_HAND, exactly the cap. The hot item's
    // ledger takes a fifth of the movements; the rest must cover the other 4,999 items.
    large = await buildLargeTenant(ctx, { items: ROWS, projects: 1, movements: 6_300 });
    const user = await ctx.owner.user.create({
      data: {
        companyId: large.tenant.companyId,
        role: 'STORES_MANAGER',
        name: 'Perf manager',
        email: `perf-${randomUUID()}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-perf-report',
      },
    });
    token = forgeAccess(large.tenant.token, { sub: user.id, role: 'STORES_MANAGER', hpid: null, sv: 1, did: 'device-perf-report' });
  }, 600_000);
  afterAll(() => ctx.close());

  it('renders a 5,000-row stock-on-hand PDF inside the 20 s budget', async () => {
    const t0 = performance.now();
    const res = await request(app.getHttpServer())
      .get(`/reports/STOCK_ON_HAND.pdf?projectId=${large.tenant.projectId}`)
      .set({ authorization: `Bearer ${token}` })
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    const took = Math.round(performance.now() - t0);
    log(`PERF report-pdf-5000=${took}ms (status ${res.status}, ${(res.body as Buffer).length} bytes, budget ${PDF_BUDGET_MS}ms)`);
    expect(res.status).toBe(200);
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(took).toBeLessThan(PDF_BUDGET_MS);
  }, 120_000);
});
