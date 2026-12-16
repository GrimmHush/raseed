import ExcelJS from 'exceljs';
import {
  bilingualCustomHeader,
  bilingualHeader,
  EXAMPLE_MARKER,
  IMPORT_TEMPLATE_VERSION,
  IMPORT_TEMPLATES,
  TEMPLATE_VERSION_KEY,
  TEMPLATE_VERSION_SHEET,
  type ImportCustomDef,
  type ImportKindValue,
} from '@raseed/shared';
import { readWorkbook } from './read-workbook';
import { templateFileName, writeTemplate } from './write-template';

async function open(buf: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

const headerTexts = (ws: ExcelJS.Worksheet) =>
  (ws.getRow(1).values as unknown[]).slice(1).map((v) => String(v));

const brand: ImportCustomDef = { key: 'brand', labelEn: 'Brand', labelAr: 'العلامة' };
const size: ImportCustomDef = { key: 'size_mm', labelEn: 'Size', labelAr: '' };

describe('writeTemplate (D-040, A6)', () => {
  it('row 1 is the bilingual header per column, then the custom fields; row 2 starts with EXAMPLE_MARKER', async () => {
    const wb = await open(await writeTemplate('ITEMS', { locale: 'en', customDefs: [brand, size] }));
    const ws = wb.worksheets[0]!;
    expect(ws.name).toBe('data');
    expect(headerTexts(ws)).toEqual([
      ...IMPORT_TEMPLATES.ITEMS.columns.map((c) => bilingualHeader(c)),
      bilingualCustomHeader(brand),
      bilingualCustomHeader(size),
    ]);
    expect(ws.getRow(1).getCell(1).font?.bold).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.getRow(2).getCell(1).value).toBe(EXAMPLE_MARKER);
    expect(ws.getRow(2).getCell(1).font?.italic).toBe(true);
    expect(ws.getRow(2).getCell(2).value).toBe(IMPORT_TEMPLATES.ITEMS.columns[1]!.example);
  });

  it('has a second sheet "how to fill" with one line per column in the downloader\'s language', async () => {
    const en = await open(await writeTemplate('MOVEMENTS', { locale: 'en', customDefs: [brand] }));
    const guide = en.getWorksheet('how to fill');
    expect(guide).toBeDefined();
    expect(en.worksheets[1]!.name).toBe('how to fill');
    const texts: string[] = [];
    guide!.eachRow((row) => texts.push((row.values as unknown[]).slice(1).map(String).join(' | ')));
    for (const c of IMPORT_TEMPLATES.MOVEMENTS.columns) expect(texts.some((t) => t.includes(c.helpEn))).toBe(true);
    expect(texts.some((t) => t.includes(bilingualCustomHeader(brand)))).toBe(true);

    const ar = await open(await writeTemplate('MOVEMENTS', { locale: 'ar', customDefs: [] }));
    const arTexts: string[] = [];
    ar.getWorksheet('how to fill')!.eachRow((row) => arTexts.push((row.values as unknown[]).slice(1).map(String).join(' | ')));
    for (const c of IMPORT_TEMPLATES.MOVEMENTS.columns) expect(arTexts.some((t) => t.includes(c.helpAr))).toBe(true);
  });

  it('is right-to-left for locale ar, left-to-right for en; the header stays bilingual', async () => {
    const ar = await open(await writeTemplate('ASSETS', { locale: 'ar', customDefs: [] }));
    expect(ar.worksheets[0]!.views[0]).toMatchObject({ rightToLeft: true });
    expect(ar.worksheets[1]!.views[0]).toMatchObject({ rightToLeft: true });
    expect(headerTexts(ar.worksheets[0]!)).toEqual(IMPORT_TEMPLATES.ASSETS.columns.map((c) => bilingualHeader(c)));
    const en = await open(await writeTemplate('ASSETS', { locale: 'en', customDefs: [] }));
    expect(en.worksheets[0]!.views[0]?.rightToLeft ?? false).toBe(false);
  });

  it.each(Object.keys(IMPORT_TEMPLATES) as ImportKindValue[])(
    '%s: reading the written template back gives zero data rows, no warnings and no unknown columns',
    async (kind) => {
      const defs = kind === 'ITEMS' || kind === 'MOVEMENTS' ? [brand, size] : [];
      const out = await readWorkbook(await writeTemplate(kind, { locale: 'ar', customDefs: defs }), IMPORT_TEMPLATES[kind], defs);
      expect(out.rows).toEqual([]);
      expect(out.issues).toEqual([]);
      expect(out.unknownColumns).toEqual([]);
    },
  );

  describe('M17 (audit 11j): data-validation lists', () => {
    const lists = { units: ['bag', 'm', 'pcs'], categories: ['Cement', 'الدهانات', 'Tiles'] };
    const colOf = (kind: ImportKindValue, key: string) => IMPORT_TEMPLATES[kind].columns.findIndex((c) => c.key === key) + 1;
    const listAt = (ws: ExcelJS.Worksheet, kind: ImportKindValue, key: string, row = 3) => ws.getCell(row, colOf(kind, key)).dataValidation;
    /** The values a list validation points at, read from the hidden sheet it references. */
    const valuesOf = (wb: ExcelJS.Workbook, formula: string): string[] => {
      const m = /^'([^']+)'!\$([A-Z]+)\$(\d+):\$([A-Z]+)\$(\d+)$/.exec(formula);
      if (!m) throw new Error(`not a quoted sheet range: ${formula}`);
      const ws = wb.getWorksheet(m[1]!)!;
      const out: string[] = [];
      for (let r = Number(m[3]); r <= Number(m[5]); r++) out.push(String(ws.getCell(`${m[2]}${r}`).value));
      return out;
    };

    it('ITEMS: the unit and category columns list the tenant\'s own values, down the whole data range', async () => {
      const wb = await open(await writeTemplate('ITEMS', { locale: 'en', customDefs: [], lists }));
      const ws = wb.worksheets[0]!;
      for (const [key, want] of [['unit', lists.units], ['category', lists.categories]] as const) {
        for (const row of [3, 500, 5001]) {
          const v = listAt(ws, 'ITEMS', key, row);
          expect(v?.type).toBe('list');
          expect(valuesOf(wb, v!.formulae![0]!)).toEqual(want);
        }
        // A new unit or category is still allowed (the importer creates a category): a warning, never a block.
        expect(listAt(ws, 'ITEMS', key)?.errorStyle).toBe('warning');
      }
      // No other column carries a list.
      expect(listAt(ws, 'ITEMS', 'code')).toBeUndefined();
      expect(listAt(ws, 'ITEMS', 'notes')).toBeUndefined();
    });

    it('MOVEMENTS: the type and return reason columns list the fixed values', async () => {
      const wb = await open(await writeTemplate('MOVEMENTS', { locale: 'ar', customDefs: [], lists }));
      const ws = wb.worksheets[0]!;
      const type = IMPORT_TEMPLATES.MOVEMENTS.columns.find((c) => c.key === 'type')!;
      const reason = IMPORT_TEMPLATES.MOVEMENTS.columns.find((c) => c.key === 'returnReason')!;
      expect(valuesOf(wb, listAt(ws, 'MOVEMENTS', 'type')!.formulae![0]!)).toEqual(type.enumValues);
      expect(valuesOf(wb, listAt(ws, 'MOVEMENTS', 'returnReason')!.formulae![0]!)).toEqual(reason.enumValues);
      // The tenant's units and categories mean nothing here.
      expect(listAt(ws, 'MOVEMENTS', 'itemCode')).toBeUndefined();
    });

    it('a tenant with no units or categories gets no list on those columns, and the template still reads back', async () => {
      const buf = await writeTemplate('ITEMS', { locale: 'en', customDefs: [], lists: { units: [], categories: [] } });
      const wb = await open(buf);
      expect(listAt(wb.worksheets[0]!, 'ITEMS', 'unit')).toBeUndefined();
      expect(listAt(wb.worksheets[0]!, 'ITEMS', 'category')).toBeUndefined();
    });

    it('the lists live on a hidden sheet after the two visible ones, so the first sheet is still the data', async () => {
      const wb = await open(await writeTemplate('ITEMS', { locale: 'en', customDefs: [], lists }));
      expect(wb.worksheets.map((w) => w.name).slice(0, 2)).toEqual(['data', 'how to fill']);
      expect(wb.worksheets.slice(2).every((w) => w.state !== 'visible')).toBe(true);
    });
  });

  describe('M17 (audit 11k): the template version cell', () => {
    it('writes _raseed_template_version = 1 on a hidden sheet', async () => {
      const wb = await open(await writeTemplate('ASSETS', { locale: 'en', customDefs: [] }));
      const ws = wb.getWorksheet(TEMPLATE_VERSION_SHEET)!;
      expect(ws).toBeDefined();
      expect(ws.state).not.toBe('visible');
      expect(ws.getCell('A1').value).toBe(TEMPLATE_VERSION_KEY);
      expect(ws.getCell('B1').value).toBe(1);
      expect(TEMPLATE_VERSION_KEY).toBe('_raseed_template_version');
      expect(IMPORT_TEMPLATE_VERSION).toBe(1);
    });
  });

  it('names the file import-<kind>.xlsx', () => {
    expect(templateFileName('ITEMS')).toBe('import-items.xlsx');
    expect(templateFileName('OPENING_BALANCES')).toBe('import-opening-balances.xlsx');
  });
});
