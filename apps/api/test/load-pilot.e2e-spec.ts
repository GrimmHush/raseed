import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { addInterval, DAY_MS, UNVERIFIED_TRIAL_DAYS } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { runMigration, type MigrationSummary } from '../scripts/pilot/index';
import { templateWorkbook } from '../scripts/pilot/read';
import { loadPilot, PilotLoadError, type LoadResult } from '../scripts/pilot/load';
import { writePilotFixture } from './fixtures/pilot-synthetic/generate';

/**
 * Task 3: `loadPilot` drives the running API over real HTTP (global fetch against a listening app):
 * signup, a free trial plan change, three projects, a stores manager, then Task 2's templates through
 * the import centre, and a platform admin's manual payments so the tenant outlives the trial. The
 * clock is pinned as in imports-pilot.e2e-spec.ts (Ruling T8-c): only `Date` is faked, so the future-date
 * exclusions Task 2 made at the same instant hold for the upload. The source is the synthetic pilot fixture
 * (test/fixtures/pilot-synthetic, M18 D-171), written to a temporary folder; its counts are derived there.
 */

const PINNED_NOW = new Date('2026-12-04T09:00:00.000Z');
const OWNER = { email: 'owner@pilot.test', password: 'pilot owner passphrase' };
const SM_EMAIL = 'stores@pilot.test';
const ADMIN = { email: 'ops@pilot.test', password: 'platform admin passphrase' };
const MONTHS = 2;

describe('load-pilot: the pilot templates into a staging tenant (Task 3)', () => {
  let ctx: TestApp;
  let baseUrl: string;
  let sourceDir: string;
  let migrationDir: string;
  let mappingsDir: string;
  let summary: MigrationSummary;
  let result: LoadResult;
  const lines: string[] = [];

  beforeAll(async () => {
    jest.useFakeTimers({
      now: PINNED_NOW,
      advanceTimers: true,
      doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
        'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    ctx = await createTestApp();
    await resetDb(ctx);
    await ctx.app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}`;
    await ctx.owner.platformAdmin.create({
      data: { email: ADMIN.email, name: 'Ops', passwordHash: await new PasswordService().hash(ADMIN.password) },
    });

    sourceDir = await mkdtemp(path.join(os.tmpdir(), 'raseed-load-pilot-source-'));
    await writePilotFixture(sourceDir);
    migrationDir = await mkdtemp(path.join(os.tmpdir(), 'raseed-load-pilot-'));
    // An empty mappings folder: client-confirmed files can never move the counts below.
    mappingsDir = await mkdtemp(path.join(os.tmpdir(), 'raseed-load-pilot-mappings-'));
    summary = await runMigration({ sourceDir, mappingsDir, outDir: migrationDir, asOf: PINNED_NOW });

    result = await loadPilot({
      baseUrl,
      outDir: migrationDir,
      companyName: 'Pilot Staging Co',
      ownerEmail: OWNER.email,
      ownerPassword: OWNER.password,
      storesManagerEmail: SM_EMAIL,
      platformAdmin: { ...ADMIN, months: MONTHS, enrol: true },
      log: (line) => lines.push(line),
    });
  }, 900_000);
  afterAll(async () => {
    await ctx.close();
    jest.useRealTimers();
    await rm(sourceDir, { recursive: true, force: true });
    await rm(migrationDir, { recursive: true, force: true });
    await rm(mappingsDir, { recursive: true, force: true });
  });

  it('creates one company with the three projects, on a plan that holds them', async () => {
    const company = await ctx.owner.company.findUniqueOrThrow({ where: { id: result.companyId } });
    expect(company.name).toBe('Pilot Staging Co');
    const projects = await ctx.owner.project.findMany({ where: { companyId: result.companyId }, orderBy: { name: 'asc' } });
    expect(projects.map((p) => p.name)).toEqual(['OSTREA', 'PAVO', 'SYMPHONY']);
    expect(result.projects).toEqual(Object.fromEntries(projects.map((p) => [p.name, p.id])));
    const sm = await ctx.owner.user.findFirstOrThrow({ where: { companyId: result.companyId, email: SM_EMAIL } });
    expect(sm.role).toBe('STORES_MANAGER');
  });

  it('commits every template: 30 items, OSTREA 27, SYMPHONY 17 and PAVO its template rows', async () => {
    expect(result.jobs.map((j) => [j.file, j.status])).toEqual([
      ['items.xlsx', 'COMMITTED'],
      ['movements-OSTREA.xlsx', 'COMMITTED'],
      ['movements-SYMPHONY.xlsx', 'COMMITTED'],
      ['movements-PAVO.xlsx', 'COMMITTED'],
    ]);
    const rows = (file: string) => summary.templates.find((t) => t.file === file)!.rows;
    for (const j of result.jobs) expect(j.rows).toBe(rows(j.file));
    expect(await ctx.owner.item.count({ where: { companyId: result.companyId } })).toBe(30);
    const movements = (name: string) => ctx.owner.movement.count({ where: { companyId: result.companyId, projectId: result.projects[name] } });
    expect(await movements('OSTREA')).toBe(27);
    expect(await movements('SYMPHONY')).toBe(17);
    expect(await movements('PAVO')).toBe(rows('movements-PAVO.xlsx'));
    // D-042: SYMPHONY's negative history was committed with the acknowledgement, and the count printed.
    const symphony = result.jobs.find((j) => j.file === 'movements-SYMPHONY.xlsx')!;
    expect(symphony.negatives).toBeGreaterThan(0);
    expect(lines.some((l) => l.includes('movements-SYMPHONY.xlsx') && l.includes(String(symphony.negatives)))).toBe(true);
  });

  it('activates the company for the months paid, stacked from the trial end', async () => {
    const sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: result.companyId } });
    expect(sub.status).toBe('ACTIVE');
    expect(result.activatedUntil).not.toBeNull();
    expect(sub.periodEndsAt?.toISOString()).toBe(result.activatedUntil);
    // Calendar months (D-050's addInterval): the first period starts at the trial end, each renewal at the last end.
    let end = sub.trialEndsAt!;
    for (let m = 0; m < MONTHS; m++) end = addInterval(end, 'MONTHLY');
    expect(result.activatedUntil).toBe(end.toISOString());
    expect(new Date(result.trialEndsAt).getTime()).toBe(sub.trialEndsAt!.getTime());
    // M11 Task 4: the loader signs the owner up through /auth/signup and never opens the verification link, so the
    // trial it stacks the paid months on is the unverified 3-day one.
    expect(sub.trialEndsAt!.getTime() - PINNED_NOW.getTime()).toBeGreaterThanOrEqual(UNVERIFIED_TRIAL_DAYS * DAY_MS - 60_000);
  });

  it('writes the stores manager credentials to a file under outDir and prints no password', async () => {
    expect(result.storesManagerCredentialsFile).toBe(path.join(migrationDir, 'stores-manager-credentials.txt'));
    const text = await readFile(result.storesManagerCredentialsFile, 'utf8');
    expect(text).toContain(SM_EMAIL);
    const temporary = /password: (\S+)/.exec(text)?.[1];
    expect(temporary).toBeDefined();
    for (const l of lines) {
      expect(l).not.toContain(temporary!);
      expect(l).not.toContain(OWNER.password);
      expect(l).not.toContain(ADMIN.password);
    }
  });

  it('a second load with the same company and owner refuses with PILOT_COMPANY_EXISTS and creates nothing', async () => {
    const before = await ctx.owner.company.count();
    const again = loadPilot({
      baseUrl,
      outDir: migrationDir,
      companyName: 'Pilot Staging Co',
      ownerEmail: OWNER.email,
      ownerPassword: OWNER.password,
      storesManagerEmail: 'stores-2@pilot.test',
      log: () => undefined,
    });
    await expect(again).rejects.toBeInstanceOf(PilotLoadError);
    await expect(again).rejects.toMatchObject({ code: 'PILOT_COMPANY_EXISTS', message: expect.stringMatching(/new PILOT_OWNER_EMAIL.*--company/) });
    expect(await ctx.owner.company.count()).toBe(before);
  }, 60_000);

  it('without the enrolment opt-in, an un-enrolled or enrolled platform admin is refused before anything is written (final review I1)', async () => {
    const fresh = { email: 'ops-fresh@pilot.test', password: 'another admin passphrase' };
    await ctx.owner.platformAdmin.create({
      data: { email: fresh.email, name: 'Ops 2', passwordHash: await new PasswordService().hash(fresh.password) },
    });
    const companies = await ctx.owner.company.count();
    const run = (admin: { email: string; password: string }, n: number) =>
      loadPilot({
        baseUrl,
        outDir: migrationDir,
        companyName: `Pilot Refused Co ${n}`,
        ownerEmail: `owner-refused-${n}@pilot.test`,
        ownerPassword: OWNER.password,
        storesManagerEmail: `stores-refused-${n}@pilot.test`,
        platformAdmin: { ...admin, months: 1, enrol: false },
      });
    await expect(run(fresh, 1)).rejects.toMatchObject({
      code: 'PILOT_PLATFORM_MFA_ENROLL_REQUIRED',
      message: expect.stringMatching(/PILOT_PLATFORM_ENROL=1.*enrol first.*in the console/),
    });
    const after = await ctx.owner.platformAdmin.findUniqueOrThrow({ where: { email: fresh.email } });
    expect(after.totpEnabledAt).toBeNull();
    expect(after.totpPendingEnc).toBeNull();
    // The loader enrolled ADMIN above: that one is refused as enrolled.
    await expect(run(ADMIN, 2)).rejects.toMatchObject({ code: 'PILOT_PLATFORM_MFA_ENROLLED' });
    expect(await ctx.owner.company.count()).toBe(companies);
  }, 60_000);

  it('a template the import does not validate stops the load and saves its issue report beside it', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'raseed-load-pilot-invalid-'));
    try {
      await writeFile(path.join(dir, 'items.xlsx'), await templateWorkbook('ITEMS', [{ code: 'BAD-1', nameEn: null, unit: null }]));
      const bad: MigrationSummary = { templates: [
          { kind: 'ITEMS', project: null, file: 'items.xlsx', rows: 1 },
          { kind: 'MOVEMENTS', project: 'PAVO', file: 'movements-PAVO.xlsx', rows: 0 },
        ], reportFile: 'x.xlsx', excluded: 0, changes: 0 };
      await writeFile(path.join(dir, 'summary.json'), JSON.stringify(bad));
      const load = loadPilot({
        baseUrl,
        outDir: dir,
        companyName: 'Pilot Invalid Co',
        ownerEmail: 'owner-invalid@pilot.test',
        ownerPassword: OWNER.password,
        storesManagerEmail: 'stores-invalid@pilot.test',
      });
      await expect(load).rejects.toMatchObject({ code: 'PILOT_IMPORT_NOT_VALIDATED' });
      const report = await readFile(path.join(dir, 'items.xlsx.issues.xlsx'));
      expect(report.subarray(0, 2).toString()).toBe('PK');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
