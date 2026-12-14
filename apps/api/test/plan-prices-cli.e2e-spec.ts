import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { formatPriceList, listPlanPrices, parseSetArgs, setPlanPrice } from '../scripts/set-plan-price';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const NAIROBI_OFFSET = 3 * 60 * 60 * 1000;
/** Mid-afternoon Nairobi on 2027-03-10, so "today" is 2027-03-10 whichever way the day is cut. */
const NOW = new Date('2027-03-10T12:00:00.000Z');
const day = (offset: number) => new Date(Date.UTC(2027, 2, 10 + offset)).toISOString().slice(0, 10);

/** M15 Task 2 (O3, O5, C15, D-117): the billing:set-price CLI. */
describe('billing:set-price (M15 Task 2)', () => {
  let ctx: TestApp;
  let directory: PlatformDirectoryService;
  const deps = () => ({ directory, operator: 'ops' });
  const set = async (args: string[], now: Date = NOW) => setPlanPrice(parseSetArgs(args), deps(), now);
  const rows = (planId = 'BASIC') => ctx.owner.planPrice.findMany({ where: { planId }, orderBy: { effectiveFrom: 'asc' } });
  const apiRoot = join(__dirname, '..');
  const runCli = (args: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/set-plan-price.ts', ...args], {
      cwd: apiRoot,
      env: process.env,
      encoding: 'utf8',
      timeout: 60_000,
    });

  beforeAll(async () => {
    ctx = await createTestApp();
    directory = ctx.app.get(PlatformDirectoryService);
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  it('refuses a date in the past', async () => {
    await expect(set(['--plan', 'BASIC', '--from', day(-1), '--monthly-kes', '9000', '--annual-kes', '90000'])).rejects.toThrow(/in the past/);
    expect(await rows()).toHaveLength(1);
  });

  it('refuses an increase dated 29 days ahead; accepts 30', async () => {
    const rise = ['--monthly-kes', '11000', '--annual-kes', '110000'];
    await expect(set(['--plan', 'BASIC', '--from', day(29), ...rise])).rejects.toThrow(/at least 30 days/);
    expect(await rows()).toHaveLength(1);
    await set(['--plan', 'BASIC', '--from', day(30), ...rise]);
    const [, added] = await rows();
    // 00:00 Africa/Nairobi of that day, as an instant.
    expect(added).toMatchObject({ monthlyPriceKes: 11000, annualPriceKes: 110000, createdBy: 'cli:ops' });
    expect(added!.effectiveFrom.getTime()).toBe(Date.UTC(2027, 3, 9) - NAIROBI_OFFSET);
  });

  it('judges a rise by any KES column, not only the plan price', async () => {
    await expect(set(['--plan', 'BASIC', '--from', day(5), '--seat-kes', '9999'])).rejects.toThrow(/at least 30 days/);
    await expect(set(['--plan', 'BASIC', '--from', day(5), '--project-kes', '99999'])).rejects.toThrow(/at least 30 days/);
  });

  it('accepts a decrease dated today', async () => {
    const [epoch] = await rows();
    await set(['--plan', 'BASIC', '--from', day(0), '--monthly-kes', '9000', '--annual-kes', '90000']);
    const [, added] = await rows();
    expect(added!.effectiveFrom.getTime()).toBe(Date.UTC(2027, 2, 10) - NAIROBI_OFFSET);
    // Omitted fields copy the row in effect at --from.
    expect(added).toMatchObject({
      monthlyPriceKes: 9000,
      annualPriceKes: 90000,
      extraSeatPriceKes: epoch!.extraSeatPriceKes,
      extraProjectPriceKes: epoch!.extraProjectPriceKes,
      monthlyPriceUsd: epoch!.monthlyPriceUsd,
      annualPriceUsd: epoch!.annualPriceUsd,
    });
  });

  it('"today" turns at 00:00 Africa/Nairobi, not at UTC midnight', async () => {
    // 2027-03-10 00:00 Nairobi is 2027-03-09 21:00 UTC.
    const midnight = new Date(Date.UTC(2027, 2, 10) - NAIROBI_OFFSET);
    const cut = ['--monthly-kes', '9000', '--annual-kes', '90000'];
    // At midnight, 2027-03-09 is already the past; 1 ms before it, it is still today.
    await expect(set(['--plan', 'BASIC', '--from', day(-1), ...cut], midnight)).rejects.toThrow(/in the past \(today is 2027-03-10 in Nairobi\)/);
    await set(['--plan', 'BASIC', '--from', day(-1), ...cut], new Date(midnight.getTime() - 1));
    expect(await rows()).toHaveLength(2);
    // The 30 days count from that Nairobi day too: at midnight on 03-10 a rise for 04-09 is allowed, for 04-08 not.
    await resetDb(ctx);
    const rise = ['--monthly-kes', '11000', '--annual-kes', '110000'];
    await expect(set(['--plan', 'BASIC', '--from', day(29), ...rise], midnight)).rejects.toThrow(/at least 30 days/);
    await set(['--plan', 'BASIC', '--from', day(30), ...rise], midnight);
    expect(await rows()).toHaveLength(2);
  });

  it('a mixed change (one KES price down, another up) is an increase and needs the 30 days', async () => {
    const mixed = ['--monthly-kes', '9000', '--annual-kes', '90000', '--seat-kes', '9999'];
    await expect(set(['--plan', 'BASIC', '--from', day(5), ...mixed])).rejects.toThrow(/at least 30 days/);
    expect(await rows()).toHaveLength(1);
    await set(['--plan', 'BASIC', '--from', day(30), ...mixed]);
    expect(await rows()).toHaveLength(2);
  });

  it('refuses annual != 10 x monthly without --allow-non-10x', async () => {
    const args = ['--plan', 'BASIC', '--from', day(0), '--monthly-kes', '9000', '--annual-kes', '95000'];
    await expect(set(args)).rejects.toThrow(/10 x monthly/);
    expect(await rows()).toHaveLength(1);
    await set([...args, '--allow-non-10x']);
    expect((await rows())[1]).toMatchObject({ monthlyPriceKes: 9000, annualPriceKes: 95000 });
  });

  it('refuses a second row on the same plan and date', async () => {
    const args = ['--plan', 'PROFESSIONAL', '--from', day(0), '--monthly-kes', '17000', '--annual-kes', '170000'];
    await set(args);
    await expect(set(['--plan', 'PROFESSIONAL', '--from', day(0), '--monthly-kes', '16000', '--annual-kes', '160000'])).rejects.toThrow(/already has a price row/);
    expect(await rows('PROFESSIONAL')).toHaveLength(2);
  });

  it('refuses a second scheduled row while one is pending', async () => {
    await set(['--plan', 'BASIC', '--from', day(40), '--monthly-kes', '11000', '--annual-kes', '110000']);
    await expect(set(['--plan', 'BASIC', '--from', day(60), '--monthly-kes', '12000', '--annual-kes', '120000'])).rejects.toThrow(/already scheduled/);
    // A decrease is refused too: the rule covers any new row for the plan. Another plan is unaffected.
    await expect(set(['--plan', 'BASIC', '--from', day(0), '--monthly-kes', '8000', '--annual-kes', '80000'])).rejects.toThrow(/already scheduled/);
    expect(await rows()).toHaveLength(2);
    await set(['--plan', 'ENTERPRISE', '--from', day(0), '--monthly-kes', '29000', '--annual-kes', '290000']);
    expect(await rows('ENTERPRISE')).toHaveLength(2);
  });

  it('refuses invalid input and an unknown plan, writing nothing', async () => {
    for (const args of [
      ['--plan', 'GOLD', '--from', day(0), '--monthly-kes', '1', '--annual-kes', '10'],
      ['--plan', 'BASIC', '--from', '2027-02-30', '--monthly-kes', '1', '--annual-kes', '10'],
      ['--plan', 'BASIC', '--from', '10/03/2027', '--monthly-kes', '1', '--annual-kes', '10'],
      ['--plan', 'BASIC', '--from', day(0), '--monthly-kes', '-5', '--annual-kes', '-50'],
      ['--plan', 'BASIC', '--from', day(0), '--monthly-kes', '9000.5', '--annual-kes', '90005'],
      ['--plan', 'BASIC', '--from', day(0), '--bogus', '1'],
      ['--plan', 'BASIC', '--from', day(0)],
    ]) {
      await expect(set(args)).rejects.toThrow();
    }
    expect(await ctx.owner.planPrice.count()).toBe(3);
    expect(await ctx.owner.platformAuditLog.count()).toBe(0);
  });

  it('writes one PLAN_PRICE_SCHEDULED platform audit row', async () => {
    await set(['--plan', 'BASIC', '--from', day(0), '--monthly-kes', '9000', '--annual-kes', '90000']);
    await expect(set(['--plan', 'BASIC', '--from', day(0), '--monthly-kes', '9000', '--annual-kes', '90000'])).rejects.toThrow();
    const audit = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLAN_PRICE_SCHEDULED' } });
    expect(audit).toHaveLength(1);
    expect(await ctx.owner.platformAuditLog.count()).toBe(1);
    expect(audit[0]).toMatchObject({
      platformAdminId: null,
      companyId: null,
      details: { via: 'cli', planId: 'BASIC', effectiveFrom: '2027-03-09T21:00:00.000Z', createdBy: 'cli:ops', monthlyPriceKes: 9000, annualPriceKes: 90000 },
    });
  });

  it('list prints plan, from, amounts, createdBy and nothing else', async () => {
    await set(['--plan', 'BASIC', '--from', day(0), '--monthly-kes', '9000', '--annual-kes', '90000']);
    const all = await listPlanPrices(deps());
    expect(Object.keys(all[0]!).sort()).toEqual(
      ['annualPriceKes', 'annualPriceUsd', 'createdBy', 'effectiveFrom', 'extraProjectPriceKes', 'extraProjectPriceUsd', 'extraSeatPriceKes', 'extraSeatPriceUsd', 'monthlyPriceKes', 'monthlyPriceUsd', 'planId'].sort(),
    );
    const out = formatPriceList(all);
    expect(out.split('\n')[0]).toMatch(/^plan\s+from\s+monthlyKes\s+annualKes\s+seatKes\s+projectKes\s+monthlyUsd\s+annualUsd\s+seatUsd\s+projectUsd\s+createdBy$/);
    expect(out).toContain('2027-03-09T21:00:00.000Z');
    expect(out).toContain('cli:ops');
    expect(out).toContain('1970-01-01T00:00:00.000Z');
    expect(out.split('\n')).toHaveLength(1 + 4);
    const ids = (await ctx.owner.planPrice.findMany({ select: { id: true } })).map((r) => r.id);
    for (const id of ids) expect(out).not.toContain(id);
  });

  it('runs as a CLI process (exit 0 / 1 and usage)', async () => {
    // The baseline's author depends on how the database was built: 'migration' where plans existed before M15's
    // backfill, 'seed' on a fresh database (CI). Read it, so the list is checked for the row it must print.
    const [baseline] = await rows();
    expect(baseline!.createdBy).toMatch(/^(migration|seed)$/);
    const list = runCli(['list']);
    expect({ status: list.status }).toEqual({ status: 0 });
    expect(list.stdout).toContain('BASIC');
    expect(list.stdout).toContain(baseline!.createdBy);

    const today = new Date(Date.now() + NAIROBI_OFFSET).toISOString().slice(0, 10);
    const ok = runCli(['set', '--plan', 'BASIC', '--from', today, '--monthly-kes', '9000', '--annual-kes', '90000']);
    expect({ status: ok.status, out: ok.stdout }).toEqual({ status: 0, out: expect.stringContaining('price row added: BASIC') });
    expect(await rows()).toHaveLength(2);
    expect(await ctx.owner.platformAuditLog.count({ where: { action: 'PLAN_PRICE_SCHEDULED' } })).toBe(1);

    const refused = runCli(['set', '--plan', 'BASIC', '--from', today, '--monthly-kes', '8000', '--annual-kes', '80000']);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/already has a price row/);

    for (const args of [[], ['frobnicate'], ['set', '--plan', 'BASIC']]) {
      const usage = runCli(args);
      expect(usage.status).toBe(1);
      expect(usage.stderr).toContain('usage: billing:set-price');
    }
  }, 180_000);

  it('an error that is not a refusal is printed through safeTrace: its class, never a connection string', async () => {
    const down = spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/set-plan-price.ts', 'list'], {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: 'postgresql://raseed_app:sekrit-pw-123@127.0.0.1:1/raseed_test' },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(down.status).toBe(1);
    expect(down.stderr).toMatch(/PrismaClient\w*Error/);
    expect(down.stderr).not.toContain('sekrit-pw-123');
  }, 120_000);
});
