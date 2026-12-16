import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DAY_MS } from '@raseed/shared';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { formatPublishPlan, parseEffectiveAt, parsePublishArgs, publishTerms } from '../scripts/legal-publish';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const NAIROBI_OFFSET = 3 * 60 * 60 * 1000;

/** M17c (C3): the legal:publish CLI, run like billing:set-price (a dry run unless --execute). */
describe('legal:publish (M17c C3)', () => {
  let ctx: TestApp;
  let directory: PlatformDirectoryService;
  let dir: string;
  let bodyEn: string;
  let bodyAr: string;
  const apiRoot = join(__dirname, '..');
  /** A day `offset` days from the real today (the database stamps publishedAt with its own clock). */
  const day = (offset: number) => new Date(Date.now() + NAIROBI_OFFSET + offset * DAY_MS).toISOString().slice(0, 10);
  const args = (version: string, effective: string, extra: string[] = []) => [
    '--version',
    version,
    '--effective-at',
    effective,
    '--summary-en',
    'We changed the refund section.',
    '--summary-ar',
    'غيّرنا قسم الاسترداد.',
    '--body-en-file',
    bodyEn,
    '--body-ar-file',
    bodyAr,
    ...extra,
  ];
  const publish = async (argv: string[]) => publishTerms(parsePublishArgs(argv), { directory, operator: 'ops' }, new Date());
  const runCli = (argv: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/legal-publish.ts', ...argv], { cwd: apiRoot, env: process.env, encoding: 'utf8', timeout: 60_000 });

  beforeAll(async () => {
    ctx = await createTestApp();
    directory = ctx.app.get(PlatformDirectoryService);
    dir = mkdtempSync(join(tmpdir(), 'legal-publish-'));
    bodyEn = join(dir, 'terms.en.md');
    bodyAr = join(dir, 'terms.ar.md');
    writeFileSync(bodyEn, '# Terms of Service\n\nEnglish text.\n');
    // With a UTF-8 byte-order mark, as some Windows editors save it: stripped.
    writeFileSync(bodyAr, '\uFEFF# شروط الخدمة\n\nالنص العربي.\n');
  });
  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await ctx.close();
  });
  beforeEach(() => resetDb(ctx));

  it('a dry run (no --execute) checks and prints, and writes nothing', async () => {
    const result = await publish(args(day(0), 'now'));
    expect(result.published).toBe(false);
    expect(formatPublishPlan(result)).toMatch(/DRY RUN/);
    expect(await ctx.owner.termsVersion.count()).toBe(0);
    expect(await ctx.owner.platformAuditLog.count()).toBe(0);
  });

  it('--execute publishes the version with both bodies, stamped by the server, and audits it once', async () => {
    const version = day(0);
    const result = await publish(args(version, 'now', ['--execute']));
    expect(result.published).toBe(true);
    const [row, ...more] = await ctx.owner.termsVersion.findMany();
    expect(more).toHaveLength(0);
    expect(row).toMatchObject({
      version,
      isMaterial: false,
      summaryEn: 'We changed the refund section.',
      summaryAr: 'غيّرنا قسم الاسترداد.',
      bodyEn: '# Terms of Service\n\nEnglish text.\n',
      bodyAr: '# شروط الخدمة\n\nالنص العربي.\n',
      createdBy: 'cli:ops',
    });
    expect(Math.abs(row!.publishedAt.getTime() - Date.now())).toBeLessThan(10_000);
    const audit = await ctx.owner.platformAuditLog.findMany({ where: { action: 'TERMS_VERSION_PUBLISHED' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ platformAdminId: null, companyId: null, details: { via: 'cli', version, isMaterial: false } });
    // Fix round 1 (M5): the audit row and the printout carry what the database stored. With `now` the stored
    // effectiveAt is the database's clock (raised to its publishedAt), never the CLI's earlier one.
    const stored = { publishedAt: row!.publishedAt.toISOString(), effectiveAt: row!.effectiveAt.toISOString() };
    expect(row!.effectiveAt.getTime()).toBeGreaterThanOrEqual(row!.publishedAt.getTime());
    expect(audit[0]!.details).toMatchObject(stored);
    expect(result.stored).toEqual({ publishedAt: row!.publishedAt, effectiveAt: row!.effectiveAt });
    const printed = formatPublishPlan(result);
    expect(printed).toContain(`effective ${stored.effectiveAt}`);
    expect(printed).toContain(`published ${stored.publishedAt}`);
  });

  // Fix round 1 (M6, M7): a version published by another run between this run's check and its insert is refused by the
  // database (trigger terms_versions_rules, under its lock), and the operator reads why, not a driver trace.
  it('a stale check loses to the database: a readable refusal naming the rule, and nothing written', async () => {
    await publish(args(`${day(0)}.2`, day(5), ['--execute']));
    // A directory that still sees no published version, as a run that read the latest before the other one published.
    const stale = Object.create(directory) as PlatformDirectoryService;
    stale.latestTermsVersion = async () => null;
    for (const [argv, rule] of [
      [args(`${day(0)}.1`, day(6), ['--execute']), /terms_versions_increasing.*must be later than the latest published version/s],
      [args(`${day(0)}.3`, day(4), ['--execute']), /terms_versions_not_before_latest.*before the latest published version takes effect/s],
    ] as const) {
      const error = await publishTerms(parsePublishArgs(argv), { directory: stale, operator: 'ops' }, new Date()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      // A plain Error, so main() prints its message rather than safeTrace's frames.
      expect((error as Error).constructor).toBe(Error);
      expect((error as Error).message).toMatch(/^refusing /);
      expect((error as Error).message).toMatch(rule);
    }
    expect(await ctx.owner.termsVersion.count()).toBe(1);
    expect(await ctx.owner.platformAuditLog.count()).toBe(1);
  });

  it('a material version needs 30 days: an effective date 29 days ahead is refused, 31 days ahead is published', async () => {
    await expect(publish(args(day(0), day(29), ['--material', '--execute']))).rejects.toThrow(/at least 30 days after it is published/);
    expect(await ctx.owner.termsVersion.count()).toBe(0);
    await publish(args(day(0), day(31), ['--material', '--execute']));
    // The stored instant is the one the CLI parsed (00:00 Africa/Nairobi), through the raw insert's cast.
    expect(await ctx.owner.termsVersion.findFirst()).toMatchObject({ isMaterial: true, effectiveAt: parseEffectiveAt(day(31), new Date()) });
  });

  it('stores an instant with a zone exactly', async () => {
    const instant = `${day(40)}T09:30:00+03:00`;
    await publish(args(day(0), instant, ['--material', '--execute']));
    const row = await ctx.owner.termsVersion.findFirst();
    expect(row!.effectiveAt.toISOString()).toBe(new Date(Date.parse(instant)).toISOString());
  });

  it('versions only increase, and a new one never takes effect before the latest', async () => {
    await publish(args(`${day(0)}.2`, 'now', ['--execute']));
    await expect(publish(args(`${day(0)}.1`, 'now', ['--execute']))).rejects.toThrow(/must be later than the latest published version/);
    await expect(publish(args(`${day(0)}.2`, 'now', ['--execute']))).rejects.toThrow(/must be later than the latest published version/);
    expect(await ctx.owner.termsVersion.count()).toBe(1);
  });

  // Fix round 1 (Task 2 review M8): the check, then the database under a stale check, each a readable refusal.
  it('refuses a minor version while a material one is published and not yet in effect', async () => {
    await publish(args(`${day(0)}.1`, day(31), ['--material', '--execute']));
    await expect(publish(args(`${day(0)}.2`, day(32), ['--execute']))).rejects.toThrow(
      /the material version .* takes effect at .*; until then only a material version can follow it/,
    );
    const stale = Object.create(directory) as PlatformDirectoryService;
    stale.latestTermsVersion = async () => null;
    const error = (await publishTerms(parsePublishArgs(args(`${day(0)}.2`, day(32), ['--execute'])), { directory: stale, operator: 'ops' }, new Date()).catch(
      (e: unknown) => e,
    )) as Error;
    expect(error.constructor).toBe(Error);
    expect(error.message).toMatch(/^refusing .*terms_versions_material_pending.*only a material version can follow/s);
    await publish(args(`${day(0)}.2`, day(32), ['--material', '--execute']));
    expect(await ctx.owner.termsVersion.count()).toBe(2);
  });

  it('refuses bad input and writes nothing', async () => {
    for (const argv of [
      args('v2', day(0)),
      args(day(0), '01/02/2027'),
      args(day(0), day(-1), ['--execute']),
      [...args(day(0), 'now').filter((a) => a !== bodyAr), join(dir, 'missing.md')],
      args(day(0), 'now', ['--bogus']),
      ['--version', day(0)],
    ]) {
      await expect(publish(argv)).rejects.toThrow();
    }
    expect(await ctx.owner.termsVersion.count()).toBe(0);
    expect(await ctx.owner.platformAuditLog.count()).toBe(0);
  });

  it('reads `now`, a bare date as 00:00 Africa/Nairobi, and an instant with its zone', () => {
    const now = new Date('2027-01-15T10:00:00.000Z');
    expect(parseEffectiveAt('now', now)).toEqual(now);
    expect(parseEffectiveAt('2027-02-01', now).toISOString()).toBe('2027-01-31T21:00:00.000Z');
    expect(parseEffectiveAt('2027-02-01T09:00:00+03:00', now).toISOString()).toBe('2027-02-01T06:00:00.000Z');
    expect(() => parseEffectiveAt('2027-02-30', now)).toThrow();
    expect(() => parseEffectiveAt('2027-02-01T09:00', now)).toThrow();
  });

  it('refuses a bare date of today for an immediate version: its midnight has passed (use now)', async () => {
    await expect(publish(args(day(0), day(0)))).rejects.toThrow(/effectiveAt: is before publishedAt/);
  });

  it('runs as a CLI process: a dry run, then --execute, then a refusal and the usage line (exit 0 / 1)', async () => {
    const version = day(0);
    const dry = runCli(args(version, 'now'));
    expect({ status: dry.status, out: dry.stdout }).toEqual({ status: 0, out: expect.stringContaining('DRY RUN') });
    expect(await ctx.owner.termsVersion.count()).toBe(0);

    const ok = runCli(args(version, 'now', ['--execute']));
    expect({ status: ok.status, out: ok.stdout }).toEqual({ status: 0, out: expect.stringContaining(`published Terms version ${version}`) });
    expect(await ctx.owner.termsVersion.count()).toBe(1);

    const again = runCli(args(version, 'now', ['--execute']));
    expect(again.status).toBe(1);
    expect(again.stderr).toMatch(/must be later than the latest published version/);

    const usage = runCli([]);
    expect(usage.status).toBe(1);
    expect(usage.stderr).toContain('usage: legal:publish');
  }, 180_000);
});
