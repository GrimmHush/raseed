import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { CONSOLIDATED_FILE, CONSOLIDATED_LOG_SHEET } from './convert';
import { formatReconciliation, reconcile, type TotalsByCode } from './reconcile';

/** A consolidated log: header, then rows [code, -, -, date, project, -, -, -, -, -, qtyIn, unitPrice, -, qtyOut] (columns by position, A6). */
async function fixture(dir: string, log: (string | number | null)[][]): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(CONSOLIDATED_LOG_SHEET);
  ws.addRow(['', '', '', 'Date', 'Project Name']);
  for (const [code, date, qtyIn, price, qtyOut] of log) {
    const row: (string | number | null)[] = new Array(14).fill(null);
    row[0] = code!;
    row[3] = date!;
    row[4] = 'Ostrea';
    row[10] = qtyIn!;
    row[11] = price!;
    row[13] = qtyOut!;
    ws.addRow(row);
  }
  await wb.xlsx.writeFile(path.join(dir, CONSOLIDATED_FILE));
}

describe('pilot reconcile', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'reconcile-'));
    // CEM-1: 10 in at 5, 4 out (avg 5) = 6 / 30. PIP-2: 3 in at 2 = 3 / 6.
    await fixture(dir, [
      ['CEM-1', '2026-01-01', 10, 5, null],
      ['CEM-1', '2026-01-02', null, null, 4],
      ['PIP-2', '2026-01-03', 3, 2, null],
    ]);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const loaded = (m: Record<string, [string, string]>): (() => Promise<TotalsByCode>) => async () =>
    new Map(Object.entries(m).map(([k, [qty, value]]) => [k, { qty, value }]));

  it('reports no difference when the loaded totals match the workbook', async () => {
    const r = await reconcile(dir, loaded({ 'CEM-1': ['6', '30'], 'PIP-2': ['3', '6.00'] }));
    expect(r.differences).toEqual([]);
    expect(r.items).toBe(2);
    expect(formatReconciliation(r)).toContain('RECONCILED');
  });

  it('reports per-item quantity and value differences, and a missing item', async () => {
    const r = await reconcile(dir, loaded({ 'CEM-1': ['5', '30'], 'PIP-2': ['3', '9'] }));
    expect(r.differences.map((d) => d.code)).toEqual(['CEM-1', 'PIP-2']);
    expect(r.differences[0]).toEqual({ code: 'CEM-1', workbook: { qty: '6', value: '30' }, loaded: { qty: '5', value: '30' } });
    const missing = await reconcile(dir, loaded({ 'CEM-1': ['6', '30'] }));
    expect(missing.differences).toEqual([{ code: 'PIP-2', workbook: { qty: '3', value: '6' }, loaded: null }]);
    expect(formatReconciliation(missing)).toContain('1 item(s) differ');
  });
});

describe('pilot reconcile database guard', () => {
  it('refuses a non-local database URL before connecting', () => {
    const { assertLocalSeedDatabase } = jest.requireActual<typeof import('../seed-guard')>('../seed-guard');
    expect(() => assertLocalSeedDatabase({ DATABASE_URL: 'postgresql://u:p@db.example.com:5432/raseed' }, ['DATABASE_URL'])).toThrow(/localhost/);
  });
});
