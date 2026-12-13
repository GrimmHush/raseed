import ExcelJS from 'exceljs';
import {
  bilingualCustomHeader,
  bilingualHeader,
  EXAMPLE_MARKER,
  IMPORT_TEMPLATES,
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

  it('names the file import-<kind>.xlsx', () => {
    expect(templateFileName('ITEMS')).toBe('import-items.xlsx');
    expect(templateFileName('OPENING_BALANCES')).toBe('import-opening-balances.xlsx');
  });
});
