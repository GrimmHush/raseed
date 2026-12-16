import type { PrismaService } from '../../src/prisma/prisma.service';
import { CONSOLIDATED_FILE, CONSOLIDATED_LOG_SHEET, OSTREA_SITE_FILE, SITE_LOG_SHEET } from './convert';
import type { PilotSheets } from './index';
import { compareTotals, formatReconciliation, main, reconcile, workbookTotals, type TotalsByCode } from './reconcile';
import { AS_OF, directory, sheet } from './test-books';
import type { Raw } from './read';

const day = (month: number, d: number) => new Date(Date.UTC(2026, month - 1, d));
const HEADERS = ['', 'Description', 'Unit', 'Date', 'Project Name', 'Block/Villa', 'Floor', 'Apartment', 'Element', 'Doc No', 'Qty In', 'Unit Price', 'Total In Value', 'Qty Out', 'Item Balance', 'Current Stock Value', 'Supervisor'];
interface Line {
  code: string;
  date: Date;
  qtyIn?: number;
  price?: number;
  qtyOut?: number;
}
/** A transactions log (A6 positions); `project` fills the Project Name column the consolidated log is filtered by. */
function logSheet(name: string, project: string | null, lines: Line[]) {
  return sheet(
    name,
    HEADERS,
    lines.map((l) => {
      const r: Raw[] = new Array(17).fill(null);
      r[0] = l.code;
      r[3] = l.date;
      r[4] = project;
      r[10] = l.qtyIn ?? null;
      r[11] = l.price ?? null;
      r[13] = l.qtyOut ?? null;
      return r;
    }),
  );
}

const item = (code: string): Raw[] => [code, 'Cat', `Item ${code}`, 'EA', null, null, null, null, null];

/** OSTREA from the site workbook's log, SYMPHONY from the consolidated log (index.ts, Ruling M7-f). */
function books(ostrea: Line[], symphony: Line[], codes = ['A-1', 'B-2', 'C-3']): PilotSheets {
  return {
    directory: { ref: { file: CONSOLIDATED_FILE, sheet: 'Master_Items_Directory' }, ws: directory(codes.map(item)) },
    logs: [
      { project: 'OSTREA', sheet: { ref: { file: OSTREA_SITE_FILE, sheet: SITE_LOG_SHEET }, ws: logSheet(SITE_LOG_SHEET, null, ostrea) }, filter: null },
      { project: 'SYMPHONY', sheet: { ref: { file: CONSOLIDATED_FILE, sheet: CONSOLIDATED_LOG_SHEET }, ws: logSheet(CONSOLIDATED_LOG_SHEET, 'SYMPHONY', symphony) }, filter: 'SYMPHONY' },
    ],
    intersite: null,
    dateCorrections: null,
    elementMapping: null,
    transferMapping: null,
  };
}

const loaded = (m: Record<string, [string, string]>): (() => Promise<TotalsByCode>) => async () =>
  new Map(Object.entries(m).map(([k, [qty, value]]) => [k, { qty, value }]));

describe('pilot reconcile: the workbook side is the loader pipeline', () => {
  it('values each (project, item) ledger on its own, then sums per item code (two projects, two prices)', async () => {
    // OSTREA: 10 at 5, 5 out (5 left, 25). SYMPHONY: 10 at 7 (70). Pooled would value 15 at avg 6 = 90, not 95.
    const { totals } = await workbookTotals(
      books([{ code: 'A-1', date: day(3, 1), qtyIn: 10, price: 5 }, { code: 'A-1', date: day(3, 2), qtyOut: 5 }], [{ code: 'A-1', date: day(3, 1), qtyIn: 10, price: 7 }]),
      AS_OF,
    );
    expect(totals.get('A-1')).toEqual({ qty: '15', value: '95' });
  });

  it('holds an unpriced receipt at quantity and no value', async () => {
    const { totals } = await workbookTotals(books([{ code: 'B-2', date: day(3, 1), qtyIn: 4 }], []), AS_OF);
    expect(totals.get('B-2')).toEqual({ qty: '4', value: '0' });
  });

  it('gives a receipt after a negative balance no basis from the shortfall (engine rule)', async () => {
    // 3 out first (-3), then 5 in at 10: the average is 10 on its own, so 2 left worth 20 (not averaged against -3).
    const { totals } = await workbookTotals(books([{ code: 'C-3', date: day(3, 1), qtyOut: 3 }, { code: 'C-3', date: day(3, 2), qtyIn: 5, price: 10 }], []), AS_OF);
    expect(totals.get('C-3')).toEqual({ qty: '2', value: '20' });
  });

  it('leaves out, and counts, a row the loader excludes (unknown item code)', async () => {
    const r = await workbookTotals(books([{ code: 'A-1', date: day(3, 1), qtyIn: 1, price: 2 }, { code: 'ZZ-9', date: day(3, 1), qtyIn: 9, price: 9 }], []), AS_OF);
    expect(r.excluded).toBe(1);
    expect(r.totals.has('ZZ-9')).toBe(false);
    expect(r.totals.get('A-1')).toEqual({ qty: '1', value: '2' });
  });
});

describe('pilot reconcile: the comparison', () => {
  const sheets = () => books([{ code: 'A-1', date: day(3, 1), qtyIn: 10, price: 5 }, { code: 'B-2', date: day(3, 1), qtyIn: 3, price: 2 }], []);

  it('reports no difference when the loaded totals match', async () => {
    const r = await reconcile(sheets(), AS_OF, loaded({ 'A-1': ['10', '50'], 'B-2': ['3', '6.00'] }));
    expect(r.differences).toEqual([]);
    expect(formatReconciliation(r)).toContain('RECONCILED');
    expect(formatReconciliation(r)).toContain('Transfers');
  });

  it('reports per-item quantity and value differences, and a missing item, in the verdict with the excluded count', async () => {
    const r = await reconcile(sheets(), AS_OF, loaded({ 'A-1': ['9', '50'], 'B-2': ['3', '7'] }));
    expect(r.differences).toEqual([
      { code: 'A-1', workbook: { qty: '10', value: '50' }, loaded: { qty: '9', value: '50' } },
      { code: 'B-2', workbook: { qty: '3', value: '6' }, loaded: { qty: '3', value: '7' } },
    ]);
    const missing = await reconcile(sheets(), AS_OF, loaded({ 'A-1': ['10', '50'] }));
    expect(missing.differences).toEqual([{ code: 'B-2', workbook: { qty: '3', value: '6' }, loaded: null }]);
    expect(formatReconciliation(missing)).toMatch(/1 item\(s\) differ \(0 row\(s\) excluded\)/);
  });

  it('reports an item only the loaded side holds', () => {
    const r = compareTotals(new Map(), new Map([['X-9', { qty: '1', value: '1' }]]));
    expect(r.differences).toEqual([{ code: 'X-9', workbook: null, loaded: { qty: '1', value: '1' } }]);
  });
});

describe('pilot reconcile: main', () => {
  it('runs the seed guard before it reads a file or connects', async () => {
    const makePrisma = jest.fn(() => {
      throw new Error('connected');
    });
    await expect(
      main(['--company', '0b0e1d7e-5555-4555-8555-555555555555', '--source', '/nonexistent-source'], { DATABASE_URL: 'postgresql://u:p@db.example.com:5432/raseed' }, { makePrisma: makePrisma as unknown as () => PrismaService, print: jest.fn() }),
    ).rejects.toThrow(/not a localhost database/);
    expect(makePrisma).not.toHaveBeenCalled();
  });
});
