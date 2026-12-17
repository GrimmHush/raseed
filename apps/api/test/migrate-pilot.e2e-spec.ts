import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { runMigration } from '../scripts/pilot/index';
import { REPORT_SHEETS } from '../scripts/pilot/report';
import { writePilotFixture } from './fixtures/pilot-synthetic/generate';

/**
 * The pilot migration on the synthetic pilot workbooks (Task 2, Rulings M7-b to M7-f; since M18, D-171, the
 * fixture in test/fixtures/pilot-synthetic, not the customer's originals). No database: it runs
 * `runMigration` twice with "today" pinned (Ruling T8-c's instant) and checks the outputs. The kept counts are
 * the ones `imports-pilot.e2e-spec.ts` measures through the real upload: the script's exclusion and the import
 * must agree. Each count is derived in the fixture's comments.
 */

const AS_OF = new Date('2026-12-04T09:00:00.000Z');
const TEMPLATES = ['items.xlsx', 'movements-OSTREA.xlsx', 'movements-SYMPHONY.xlsx', 'movements-PAVO.xlsx'];

async function book(file: string): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb;
}

/** Every cell value of the first sheet, row by row, as JSON (Dates as ISO strings). */
async function cellValues(file: string): Promise<string> {
  const ws = (await book(file)).worksheets[0]!;
  const rows: unknown[] = [];
  ws.eachRow((row) => rows.push(row.values));
  return JSON.stringify(rows);
}

describe('pilot migration on the synthetic pilot workbooks (Task 2)', () => {
  const dirs: string[] = [];
  let source: string;
  let first: string;
  let second: string;
  let summary: Awaited<ReturnType<typeof runMigration>>;

  beforeAll(async () => {
    for (let i = 0; i < 2; i++) dirs.push(await mkdtemp(path.join(os.tmpdir(), 'raseed-pilot-')));
    [first, second] = dirs as [string, string];
    source = await mkdtemp(path.join(os.tmpdir(), 'raseed-pilot-source-'));
    dirs.push(source);
    await writePilotFixture(source);
    // An empty mappings folder: no confirmed files, so the counts below do not move with a mappings folder
    // (the confirmed files' effect is covered by the unit tests).
    const mappings = await mkdtemp(path.join(os.tmpdir(), 'raseed-pilot-mappings-'));
    dirs.push(mappings);
    summary = await runMigration({ sourceDir: source, mappingsDir: mappings, outDir: first, asOf: AS_OF });
    await runMigration({ sourceDir: source, mappingsDir: mappings, outDir: second, asOf: AS_OF });
  }, 300_000);
  afterAll(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
  });

  it('writes the four templates; the items template holds the 30 directory items', async () => {
    expect(summary.templates.map((t) => [t.kind, t.project, t.file])).toEqual([
      ['ITEMS', null, 'items.xlsx'],
      ['MOVEMENTS', 'OSTREA', 'movements-OSTREA.xlsx'],
      ['MOVEMENTS', 'SYMPHONY', 'movements-SYMPHONY.xlsx'],
      ['MOVEMENTS', 'PAVO', 'movements-PAVO.xlsx'],
    ]);
    for (const file of TEMPLATES) {
      const ws = (await book(path.join(first, file))).worksheets[0]!;
      const t = summary.templates.find((x) => x.file === file)!;
      // Header and example row, then the data rows.
      expect(ws.actualRowCount - 2).toBe(t.rows);
    }
    expect(summary.templates[0]!.rows).toBe(30);
  });

  it("the report's Summary kept counts equal what the import commits (OSTREA 27; SYMPHONY 17)", async () => {
    const wb = await book(path.join(first, summary.reportFile));
    expect(wb.worksheets.map((w) => w.name)).toEqual([...REPORT_SHEETS]);
    const ws = wb.getWorksheet('Summary')!;
    const header = (ws.getRow(1).values as unknown[]).slice(1);
    const measure = (label: string, source: string) => {
      let value: unknown;
      ws.eachRow((row) => {
        if (row.getCell(1).value === label) value = row.getCell(header.indexOf(source) + 1).value;
      });
      return value;
    };
    expect(measure('Template rows kept', 'OSTREA')).toBe(27);
    expect(measure('Template rows kept', 'SYMPHONY')).toBe(17);
    expect(measure('Template rows kept', 'Items directory')).toBe(30);
    expect(measure('Template rows excluded', 'OSTREA')).toBe(4);
    expect(measure('Template rows excluded', 'SYMPHONY')).toBe(10);
    expect(measure('Kept receipts pending a price', 'OSTREA')).toBe(6);
    expect(measure('Kept receipts pending a price', 'SYMPHONY')).toBe(3);
    expect(measure('Items with an empty description', 'Items directory')).toBe(5);
    expect(measure('Transfer blocks', 'Inter-site transfers')).toBe(5);
    expect(measure('Sites', 'Inter-site transfers')).toBe(5);
    expect(summary.excluded).toBe(4 + 10 + (Number(measure('Template rows excluded', 'PAVO')) || 0));
  });

  it('two runs give the same summary.json and the same template cells', async () => {
    expect(await readFile(path.join(second, 'summary.json'), 'utf8')).toBe(await readFile(path.join(first, 'summary.json'), 'utf8'));
    for (const file of TEMPLATES) expect(await cellValues(path.join(second, file))).toBe(await cellValues(path.join(first, file)));
    for (const file of ['element-mapping.proposed.xlsx', 'transfer-mapping.proposed.xlsx']) {
      expect(await cellValues(path.join(second, file))).toBe(await cellValues(path.join(first, file)));
    }
  });
});
