import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type ExcelJS from 'exceljs';
import { dayInZone, parseImportDate, type ImportCell, type ImportIssue, type ImportKindValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';
import { cellsOf, readDirectory, readLog, templateWorkbook, type LogRows } from '../scripts/pilot/convert';
import { writePilotFixture } from './fixtures/pilot-synthetic/generate';

/**
 * Pilot smoke (HANDOVER section 14, A6): the pilot workbooks, converted to the templates cell for
 * cell by `scripts/pilot/convert.ts`, go through upload, the issue report, a fix pass and commit.
 * Since M18 (D-163) the workbooks are the synthetic fixture (test/fixtures/pilot-synthetic), shaped
 * like the customer's and written to a temporary folder; the originals are not in the repository.
 * Every expected count is measured from the source in this file, never hard-coded; the fixture is
 * checked to reach each issue the counts cover, so no count passes as 0 === 0.
 * A fix pass touches only what the job's issues (the issue report's content) name.
 *
 * The steps share one company: the directory is committed first, so the two logs meet a real
 * catalog. OSTREA comes from the site workbook (it has no negative ledgers); SYMPHONY from the
 * consolidated log, where D-042's negative ledgers are.
 */

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/**
 * Ruling T8-c: the clock is pinned to the instant the pilot counts are measured at, so the outcome does
 * not move when real time passes a date in the logs (the fixture's SYMPHONY log holds Date cells on
 * 2026-12-08 and 2026-12-11, after this instant). Only `Date` is faked, and it starts at this instant then advances with real time
 * (`advanceTimers: true`), so engine and job timestamps keep their order; timers, ticks and the
 * database's own clock run for real. The app runs in this process, so the pipelines' company "today"
 * reads this clock too.
 */
const PINNED_NOW = new Date('2026-12-04T09:00:00.000Z');
/** Header and example rows come first: the first data row is sheet row 3. */
const FIRST_DATA_ROW = 3;
/** The placeholder unit the fix pass gives an item with a blank unit (a stated choice, not a guess at the real unit). */
const UNIT_PLACEHOLDER = 'TBC';

type Raw = ExcelJS.CellValue;
const isBlank = (v: Raw) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

const tally = (issues: ImportIssue[]) => {
  const out: Record<string, number> = {};
  for (const i of issues) {
    const k = `${i.severity} ${i.code} ${i.column ?? '-'}`;
    out[k] = (out[k] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort(([x], [y]) => x.localeCompare(y)));
};
const tallyBy = <T>(xs: T[], key: (x: T) => string) => {
  const out: Record<string, number> = {};
  for (const x of xs) out[key(x)] = (out[key(x)] ?? 0) + 1;
  return out;
};
const count = (issues: ImportIssue[], code: string, column?: string) =>
  issues.filter((i) => i.code === code && (column === undefined || i.column === column)).length;
const errors = (issues: ImportIssue[]) => issues.filter((i) => i.severity === 'ERROR');

/** A raw source cell as the reader's normalised cell (A1), for measuring the date column. */
function asCell(v: Raw): ImportCell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return { t: 'd', v: v.toISOString().slice(0, 10) };
  if (typeof v === 'number') return { t: 'n', v };
  if (typeof v === 'string') return v.trim() === '' ? null : { t: 's', v: v.trim() };
  if (typeof v === 'object' && 'formula' in v) return { t: 'f' };
  return { t: 's', v: String(v) };
}

const RECEIPT_ONLY = ['unitPrice', 'docNo'] as const;
const ISSUE_ONLY = ['block', 'floor', 'apartment', 'element', 'supervisor'] as const;

/** What the source says the upload must report, measured from the converted rows. */
function expectedLogIssues(log: LogRows, catalog: ReadonlySet<string>, today: string) {
  const e = { UNKNOWN_ITEM: 0, INVALID_DATE: 0, AMBIGUOUS_DATE: 0, DATE_REQUIRED: 0, DATE_IN_FUTURE: 0, DATE_MAY_BE_SWAPPED: 0, notForType: {} as Record<string, number> };
  for (const r of log.rows) {
    if (!catalog.has(String(r['itemCode']).trim().toUpperCase())) e.UNKNOWN_ITEM++;
    const cell = asCell(r['date']);
    if (cell === null) e.DATE_REQUIRED++;
    else {
      const d = parseImportDate(cell, { date1904: false });
      if (!d.ok) e[d.reason === 'INVALID' ? 'INVALID_DATE' : 'AMBIGUOUS_DATE']++;
      else if (d.day > today) e.DATE_IN_FUTURE++;
      // Ruling T8-b: an Excel Date cell whose day could be its month.
      if (cell.t === 'd' && +cell.v.slice(8, 10) <= 12 && cell.v.slice(8, 10) !== cell.v.slice(5, 7)) e.DATE_MAY_BE_SWAPPED++;
    }
    // A value the row's type does not store; a Date cell in these columns is an error there instead.
    const notStored = r['type'] === 'RECEIPT' ? ISSUE_ONLY : r['type'] === 'ISSUE' ? RECEIPT_ONLY : [];
    for (const key of notStored) {
      const v = r[key];
      if (isBlank(v) || v instanceof Date) continue;
      const k = `${r['type']} ${key}`;
      e.notForType[k] = (e.notForType[k] ?? 0) + 1;
    }
  }
  return e;
}

describe('imports: the pilot workbooks end to end (section 14, A6)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let sm: string;
  let today: string;
  /** The synthetic pilot workbooks, written once for the file. */
  let pilotDir: string;
  const catalog = new Set<string>();
  /** The measured counts, printed once at the end for the close-out. */
  const pilotLog: Record<string, unknown> = {};

  beforeAll(async () => {
    jest.useFakeTimers({
      now: PINNED_NOW,
      advanceTimers: true,
      doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
        'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    ctx = await createTestApp();
    app = ctx.app;
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'pilot');
    const user = await ctx.owner.user.create({
      data: {
        companyId: a.companyId,
        role: 'STORES_MANAGER',
        name: 'Pilot stores manager',
        email: 'stores-pilot@example.com',
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    sm = forgeAccess(a.token, { sub: user.id, role: 'STORES_MANAGER', hpid: null, sv: 1, did: 'device-x' });
    const { timezone } = await ctx.owner.company.findUniqueOrThrow({ where: { id: a.companyId }, select: { timezone: true } });
    today = dayInZone(new Date(), timezone);
    expect(today).toBe(dayInZone(PINNED_NOW, timezone));
    pilotDir = await mkdtemp(path.join(os.tmpdir(), 'raseed-imports-pilot-'));
    await writePilotFixture(pilotDir);
  }, 60_000);
  afterAll(async () => {
    // eslint-disable-next-line no-console
    console.log(`PILOT COUNTS ${JSON.stringify(pilotLog, null, 1)}`);
    await ctx.close();
    jest.useRealTimers();
    if (pilotDir) await rm(pilotDir, { recursive: true, force: true });
  });

  const server = () => app.getHttpServer();
  const auth = () => ({ authorization: `Bearer ${sm}` });
  const upload = (kind: ImportKindValue, file: Buffer, projectId?: string) => {
    let req = request(server()).post('/imports').set(auth()).field('kind', kind);
    if (projectId) req = req.field('projectId', projectId);
    return req.attach('file', file, { filename: `pilot-${kind.toLowerCase()}.xlsx`, contentType: XLSX });
  };
  const commit = (id: string, body: Record<string, unknown> = {}) => request(server()).post(`/imports/${id}/commit`).set(auth()).send(body);
  const issueReport = async (id: string) => {
    const res = await request(server()).get(`/imports/${id}/issues.xlsx`).set(auth()).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect((res.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  };
  /** The sheet rows the job's issues name with an ERROR. */
  const errorRows = (issues: ImportIssue[]) => new Set(errors(issues).map((i) => i.row));

  it('ITEMS: the directory reports its blank names, then a fix pass of what the report names commits', async () => {
    const dir = await readDirectory(pilotDir);
    const blankName = dir.rows.filter((r) => isBlank(r['nameEn'])).length;
    const blankUnit = dir.rows.filter((r) => isBlank(r['unit'])).length;

    const first = await upload('ITEMS', await templateWorkbook('ITEMS', cellsOf(dir.rows))).expect(201);
    const issues = first.body.issues as ImportIssue[];
    expect(first.body.status).toBe('INVALID');
    expect(first.body.rowCount).toBe(dir.rows.length);
    expect(count(issues, 'REQUIRED', 'nameEn')).toBe(blankName);
    expect(count(issues, 'REQUIRED', 'unit')).toBe(blankUnit);
    await issueReport(first.body.id);

    // The fix pass: one handler per issue the report names; anything else fails the test.
    const fixed = dir.rows.map((r) => ({ ...r }));
    const handled: Record<string, number> = {};
    for (const i of errors(issues)) {
      const r = fixed[i.row - FIRST_DATA_ROW]!;
      const key = `${i.code} ${i.column}`;
      if (key === 'REQUIRED nameEn') r['nameEn'] = r['code'];
      else if (key === 'REQUIRED unit') r['unit'] = UNIT_PLACEHOLDER;
      else if (i.code === 'INVALID_NUMBER' && i.value === '-') r[i.column!] = null;
      else throw new Error(`no fix for ${key} "${i.value}" on row ${i.row}`);
      handled[key] = (handled[key] ?? 0) + 1;
    }
    // The fixture reaches each fix: blank names and units, and a '-' in each optional number column.
    expect(Object.keys(handled).sort()).toEqual([
      'INVALID_NUMBER m2PerBox', 'INVALID_NUMBER minQty', 'INVALID_NUMBER pcsPerBox', 'REQUIRED nameEn', 'REQUIRED unit',
    ]);
    const second = await upload('ITEMS', await templateWorkbook('ITEMS', cellsOf(fixed))).expect(201);
    expect(errors(second.body.issues)).toEqual([]);
    expect(second.body.status).toBe('VALIDATED');

    const done = await commit(second.body.id).expect(200);
    expect(done.body.status).toBe('COMMITTED');
    expect(done.body.summary).toEqual({ items: dir.rows.length, categories: count(second.body.issues, 'NEW_CATEGORY') });
    for (const r of dir.rows) catalog.add(String(r['code']).trim().toUpperCase());

    pilotLog['ITEMS'] = {
      directoryRowsWithCode: dir.rows.length,
      directoryRowsWithoutCode: dir.skippedNoCode,
      blankDescription: blankName,
      blankUnit,
      firstUpload: tally(issues),
      fixPass: handled,
      committed: done.body.summary,
    };
  }, 300_000);

  async function importLog(name: string, log: LogRows): Promise<{ negatives: number; expected: ReturnType<typeof expectedLogIssues> }> {
    const project = await ctx.owner.project.create({ data: { companyId: a.companyId, name } });
    const expected = expectedLogIssues(log, catalog, today);

    const first = await upload('MOVEMENTS', await templateWorkbook('MOVEMENTS', cellsOf(log.rows)), project.id).expect(201);
    const issues = first.body.issues as ImportIssue[];
    expect(first.body.rowCount).toBe(log.rows.length);
    expect(count(issues, 'UNKNOWN_ITEM')).toBe(expected.UNKNOWN_ITEM);
    expect(count(issues, 'INVALID_DATE')).toBe(expected.INVALID_DATE);
    expect(count(issues, 'AMBIGUOUS_DATE')).toBe(expected.AMBIGUOUS_DATE);
    expect(count(issues, 'REQUIRED', 'date')).toBe(expected.DATE_REQUIRED);
    expect(count(issues, 'DATE_IN_FUTURE')).toBe(expected.DATE_IN_FUTURE);
    expect(count(issues, 'DATE_MAY_BE_SWAPPED')).toBe(expected.DATE_MAY_BE_SWAPPED);
    const notForType: Record<string, number> = {};
    for (const i of issues.filter((x) => x.code === 'NOT_FOR_TYPE')) {
      const k = `${String(i.detail?.['type'])} ${i.column}`;
      notForType[k] = (notForType[k] ?? 0) + 1;
    }
    expect(notForType).toEqual(expected.notForType);
    await issueReport(first.body.id);

    // The fix pass: drop the rows the report names with an error; warnings stay.
    const dropped = errorRows(issues);
    const kept = log.rows.filter((_, index) => !dropped.has(index + FIRST_DATA_ROW));
    const second = await upload('MOVEMENTS', await templateWorkbook('MOVEMENTS', cellsOf(kept)), project.id).expect(201);
    const issues2 = second.body.issues as ImportIssue[];
    expect(errors(issues2)).toEqual([]);
    expect(second.body.status).toBe('VALIDATED');

    const negatives = issues2.filter((i) => i.code === 'NEGATIVE_BALANCE');
    const body = negatives.length > 0 ? { acceptNegative: true, negativeKey: second.body.negativeKey } : {};
    if (negatives.length > 0) {
      const refused = await commit(second.body.id).expect(422);
      expect(refused.body.code).toBe('IMPORT_NEGATIVE_NOT_ACCEPTED');
    }
    const done = await commit(second.body.id, body).expect(200);
    expect(done.body.status).toBe('COMMITTED');
    const keptReceiptsWithoutPrice = kept.filter((r) => r['type'] === 'RECEIPT' && isBlank(r['unitPrice'])).length;
    expect(done.body.summary).toEqual({ movements: kept.length, pricePending: keptReceiptsWithoutPrice });
    expect(await ctx.owner.movement.count({ where: { companyId: a.companyId, projectId: project.id } })).toBe(kept.length);

    pilotLog[name] = {
      converter: log.stats,
      templateRows: log.rows.length,
      firstUpload: tally(issues),
      rowsWithAnError: dropped.size,
      rowsWithAnErrorByType: tallyBy(log.rows.filter((_, index) => dropped.has(index + FIRST_DATA_ROW)), (r) => String(r['type'] ?? 'blank')),
      rowsCommitted: kept.length,
      negativeWarnings: negatives.length,
      negativeLedgers: new Set(negatives.map((i) => String(i.detail?.['itemCode']))).size,
      negativeOnExistingRows: negatives.filter((i) => i.row === 0).length,
      committed: done.body.summary,
    };
    return { negatives: negatives.length, expected };
  }

  it('MOVEMENTS, OSTREA: the site log reports its dates and codes, then the rows without errors commit', async () => {
    // A6: the site log holds no negative ledger.
    const { negatives, expected } = await importLog('OSTREA', await readLog(pilotDir, 'OSTREA_SITE', null));
    expect(negatives).toBe(0);
    // The fixture reaches what the site log's checks cover: an unreadable date, and values its rows' type does not store.
    expect(expected.AMBIGUOUS_DATE).toBeGreaterThan(0);
    expect(Object.keys(expected.notForType).sort()).toEqual(['ISSUE docNo', 'RECEIPT block', 'RECEIPT element', 'RECEIPT floor']);
  }, 300_000);

  it('MOVEMENTS, SYMPHONY: the consolidated log commits its negative history with the acknowledgement (D-042)', async () => {
    const { negatives, expected } = await importLog('SYMPHONY', await readLog(pilotDir, 'CONSOLIDATED', 'SYMPHONY'));
    expect(negatives).toBeGreaterThan(0);
    // The fixture reaches every date and code check the counts above compare.
    const reached = (['UNKNOWN_ITEM', 'INVALID_DATE', 'AMBIGUOUS_DATE', 'DATE_REQUIRED', 'DATE_IN_FUTURE', 'DATE_MAY_BE_SWAPPED'] as const).filter((k) => expected[k] > 0);
    expect(reached).toEqual(['UNKNOWN_ITEM', 'INVALID_DATE', 'AMBIGUOUS_DATE', 'DATE_REQUIRED', 'DATE_IN_FUTURE', 'DATE_MAY_BE_SWAPPED']);
  }, 300_000);
});
