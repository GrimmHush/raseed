import ExcelJS from 'exceljs';
import { renderExcel } from './excel.renderer';
import type { ReportResult } from './report.types';

const base: ReportResult = {
  id: 'STOCK_VALUATION',
  title: 'Stock valuation',
  filters: { from: null, to: null, projectId: null, projectName: null },
  generatedAt: '2026-11-20T10:00:00.000Z',
  locale: 'en',
  columns: [
    { key: 'name', label: 'Item', kind: 'text' },
    { key: 'on', label: 'Date', kind: 'date' },
    { key: 'qty', label: 'Qty', kind: 'qty' },
    { key: 'value', label: 'Value', kind: 'money' },
    { key: 'pct', label: 'Used', kind: 'percent' },
    { key: 'n', label: 'Count', kind: 'int' },
  ],
  rows: [
    { rowKind: 'ITEM', name: 'Floor tile', on: '2026-11-01', qty: '40.5', value: '400.1', pct: '12.5', n: '3' },
    { rowKind: 'SUBTOTAL', name: 'Subtotal', on: null, qty: null, value: '400.1', pct: null, n: null },
  ],
  totals: { value: '400.1' },
  provisional: false,
};

async function load(r: ReportResult): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await renderExcel(r)) as unknown as ArrayBuffer);
  return wb;
}

describe('renderExcel', () => {
  it('writes numbers with the kind numFmt, real dates, a frozen header and an autofilter', async () => {
    const ws = (await load(base)).worksheets[0]!;
    expect(ws.name).toBe('Stock valuation');
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.views[0]!.rightToLeft).toBeFalsy();
    expect(ws.autoFilter).toBeTruthy();
    expect(ws.getRow(1).values).toEqual([undefined, 'Item', 'Date', 'Qty', 'Value', 'Used', 'Count']);

    const row = ws.getRow(2);
    expect(row.getCell(1).value).toBe('Floor tile');
    expect(row.getCell(2).value).toEqual(new Date(Date.UTC(2026, 10, 1)));
    expect(row.getCell(2).numFmt).toBe('yyyy-mm-dd');
    expect(row.getCell(3).value).toBe(40.5);
    expect(row.getCell(3).numFmt).toBe('#,##0.000');
    expect(row.getCell(4).value).toBe(400.1);
    expect(row.getCell(4).numFmt).toBe('#,##0.00');
    expect(row.getCell(5).numFmt).toBe('0.0"%"');
    expect(row.getCell(6).numFmt).toBe('#,##0');
    expect(row.getCell(6).value).toBe(3);
  });

  it('renders SUBTOTAL rows bold and the server totals row labelled and bold', async () => {
    const ws = (await load(base)).worksheets[0]!;
    expect(ws.getRow(3).font?.bold).toBe(true);
    expect(ws.getRow(2).font?.bold).toBeFalsy();
    const totals = ws.getRow(5);
    expect(totals.getCell(1).value).toBe('Total');
    expect(totals.getCell(4).value).toBe(400.1);
    expect(totals.font?.bold).toBe(true);
  });

  it('marks Arabic sheets right to left and uses the Arabic labels', async () => {
    const ws = (await load({ ...base, locale: 'ar', provisional: true })).worksheets[0]!;
    expect(ws.views[0]!.rightToLeft).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.getRow(5).getCell(1).value).toBe('الإجمالي');
    expect(String(ws.getRow(7).getCell(1).value)).toContain('مؤقت');
  });

  it('names the company currency once at the end of the report, in the report language', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await renderExcel({ ...base, locale: 'ar' }, { currency: 'EGP' })) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getRow(ws.rowCount).getCell(1).value).toBe('العملة: جنيه');
    const en = new ExcelJS.Workbook();
    await en.xlsx.load((await renderExcel(base, { currency: 'USD' })) as unknown as ArrayBuffer);
    expect(en.worksheets[0]!.getRow(en.worksheets[0]!.rowCount).getCell(1).value).toBe('Currency: USD');
  });

  it('a sectioned report names the currency below the data of every sheet, in Arabic and English', async () => {
    const sectioned: ReportResult = {
      ...base,
      id: 'MOVERS',
      title: 'Fast and slow movers',
      sections: [
        { key: 'FAST', label: 'Fast movers' },
        { key: 'SLOW', label: 'Slow movers' },
      ],
      rows: [
        { section: 'FAST', name: 'A', value: '1' },
        { section: 'SLOW', name: 'C', value: '3' },
      ],
      totals: { value: '4' },
      notes: ['A movers note'],
    };
    for (const [locale, currency, line] of [
      ['ar', 'EGP', 'العملة: جنيه'],
      ['en', 'TRY', 'Currency: TRY'],
    ] as const) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await renderExcel({ ...sectioned, locale }, { currency })) as unknown as ArrayBuffer);
      expect(wb.worksheets).toHaveLength(2);
      for (const ws of wb.worksheets) {
        expect(ws.getRow(ws.rowCount).getCell(1).value).toBe(line);
        expect(ws.getRow(1).getCell(1).value).not.toBe(line);
      }
    }
  });

  it('renders one sheet per section, rows in the server order, totals once', async () => {
    const r: ReportResult = {
      ...base,
      id: 'MOVERS',
      title: 'Fast and slow movers',
      sections: [
        { key: 'FAST', label: 'Fast movers' },
        { key: 'SLOW', label: 'Slow: movers/2' },
      ],
      rows: [
        { section: 'FAST', name: 'B', value: '2' },
        { section: 'FAST', name: 'A', value: '1' },
        { section: 'SLOW', name: 'C', value: '3' },
      ],
      totals: { value: '6' },
    };
    const wb = await load(r);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Fast movers', 'Slow  movers 2']);
    expect([2, 3].map((i) => wb.worksheets[0]!.getRow(i).getCell(1).value)).toEqual(['B', 'A']);
    expect(wb.worksheets[1]!.getRow(2).getCell(1).value).toBe('C');
    // End-of-report material goes on the LAST section's sheet, as in the PDF and on screen.
    expect(wb.worksheets[0]!.rowCount).toBe(3);
    expect(wb.worksheets[1]!.getRow(4).getCell(4).value).toBe(6);
  });

  it('a sectioned report (movers) prints totals, the provisional note and notes on the last (SLOW) sheet only', async () => {
    const r: ReportResult = {
      ...base,
      id: 'MOVERS',
      title: 'Fast and slow movers',
      sections: [
        { key: 'FAST', label: 'Fast movers' },
        { key: 'SLOW', label: 'Slow movers' },
      ],
      rows: [
        { section: 'FAST', name: 'A', value: '1' },
        { section: 'SLOW', name: 'C', value: '3' },
      ],
      totals: { value: '4' },
      provisional: true,
      notes: ['A movers note'],
    };
    const wb = await load(r);
    const texts = (ws: ExcelJS.Worksheet) => {
      const out: unknown[] = [];
      ws.eachRow((row) => row.eachCell((c) => out.push(c.value)));
      return out;
    };
    const [fast, slow] = wb.worksheets;
    expect(texts(fast!)).toEqual(['Item', 'Date', 'Qty', 'Value', 'Used', 'Count', 'A', 1]);
    expect(texts(slow!)).toEqual(expect.arrayContaining(['C', 'Total', 4, 'A movers note']));
    expect(texts(slow!).some((v) => typeof v === 'string' && v.startsWith('Provisional'))).toBe(true);
  });

  it('writes text that looks like a formula as a plain string', async () => {
    const ws = (await load({ ...base, rows: [{ name: '=1+1', value: '1' }], totals: undefined })).worksheets[0]!;
    expect(ws.getRow(2).getCell(1).value).toBe('=1+1');
  });

  it('leaves the invisible isolates of a printed line out of the cells', async () => {
    const isolates = { ...base, rows: [{ ...base.rows[0]!, name: 'Location: \u2068عمارة ب\u2069 / \u20682\u2069' }] };
    const ws = (await load(isolates)).worksheets[0]!;
    expect(ws.getRow(2).getCell(1).value).toBe('Location: عمارة ب / 2');
  });

  it('writes a datetime as a real date-time cell without a zone shift, and notes below the data', async () => {
    const ws = (
      await load({
        ...base,
        columns: [{ key: 'at', label: 'Time', kind: 'datetime' }],
        rows: [{ at: '2026-11-20 23:45' }],
        totals: undefined,
        notes: ['Not period based'],
      })
    ).worksheets[0]!;
    const cell = ws.getRow(2).getCell(1);
    expect(cell.value).toEqual(new Date(Date.UTC(2026, 10, 20, 23, 45)));
    expect(cell.numFmt).toBe('yyyy-mm-dd hh:mm');
    expect(ws.getRow(4).getCell(1).value).toBe('Not period based');
  });
});
