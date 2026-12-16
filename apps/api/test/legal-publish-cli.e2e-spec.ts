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
