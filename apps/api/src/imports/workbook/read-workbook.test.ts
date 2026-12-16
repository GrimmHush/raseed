import ExcelJS from 'exceljs';
import {
  bilingualCustomHeader,
  bilingualHeader,
  ERROR_CODES,
  EXAMPLE_MARKER,
  IMPORT_MAX_ROWS,
  IMPORT_TEMPLATES,
  ISSUES_HEADER,
  TEMPLATE_VERSION_KEY,
  TEMPLATE_VERSION_SHEET,
  type ImportCustomDef,
} from '@raseed/shared';
import { loadWorkbook, readWorkbook, sheetRowsSha256 } from './read-workbook';
import { writeIssuesWorkbook } from './write-issues';

const ITEMS = IMPORT_TEMPLATES.ITEMS;
const MOVEMENTS = IMPORT_TEMPLATES.MOVEMENTS;
const HEADERS = ITEMS.columns.map((c) => bilingualHeader(c));

async function book(
  fill: (ws: ExcelJS.Worksheet, wb: ExcelJS.Workbook) => void,
  opts: { date1904?: boolean; firstSheet?: (wb: ExcelJS.Workbook) => void } = {},
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  if (opts.date1904) wb.properties.date1904 = true;
  opts.firstSheet?.(wb);
  const ws = wb.addWorksheet('data');
  fill(ws, wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Rejects with the DomainException's code and details. */
async function refusal(p: Promise<unknown>): Promise<{ code: string; status: number; details?: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    const err = e as { code: string; getStatus: () => number; details?: Record<string, unknown> };
    return { code: err.code, status: err.getStatus(), details: err.details };
  }
  throw new Error('expected a refusal');
}

// The three cases that build and parse a ~5,000-row workbook take ~300 ms alone, but under the parallel
// `pnpm -r test` that CI's check job runs they have hit Jest's default 5 s. Test-only headroom; no assertion changes.
const BIG_WORKBOOK_TIMEOUT_MS = 30_000;

describe('readWorkbook (D-040, A1, A2, A6)', () => {
  it('maps bilingual, English-only and key-only headers, with mixed cell types', async () => {
    const buf = await book((ws) => {
      // code by bilingual label (with the required star), nameEn by English label, category by key, unit by Arabic label
      ws.addRow([bilingualHeader(ITEMS.columns[0]!), 'Name (English)', 'category', 'الوحدة', 'MINQTY', 'Tracks expiry']);
      ws.addRow(['  cem-001 ', 'Cement', 'Cement', 'bag', 20, true]);
      ws.addRow([{ richText: [{ text: 'TIL' }, { text: '-002' }] }, 'Tile', 'Tiles', 'box', '١٢٠٠', 'no']);
    });
    const out = await readWorkbook(buf, ITEMS, []);
    expect(out.date1904).toBe(false);
    expect(out.unknownColumns).toEqual([]);
    expect(out.issues).toEqual([]);
    expect(out.rows).toHaveLength(2);
    expect(out.rows[0]).toEqual({
      row: 2,
      cells: expect.objectContaining({
        code: { t: 's', v: 'cem-001' },
        nameEn: { t: 's', v: 'Cement' },
        category: { t: 's', v: 'Cement' },
        unit: { t: 's', v: 'bag' },
        minQty: { t: 'n', v: 20 },
        tracksExpiry: { t: 's', v: 'true' },
        nameAr: null,
        notes: null,
      }),
      custom: {},
    });
    expect(out.rows[1]!.row).toBe(3);
    expect(out.rows[1]!.cells.code).toEqual({ t: 's', v: 'TIL-002' });
    expect(out.rows[1]!.cells.minQty).toEqual({ t: 's', v: '١٢٠٠' });
    // Every template key is present on every row, absent columns as null.
    expect(Object.keys(out.rows[0]!.cells).sort()).toEqual(ITEMS.columns.map((c) => c.key).sort());
  });

  it('skips the example row and fully blank rows, and keeps sheet row numbers', async () => {
    const buf = await book((ws) => {
      ws.addRow(HEADERS);
      ws.addRow([EXAMPLE_MARKER, ...ITEMS.columns.slice(1).map((c) => c.example)]);
      ws.addRow(['A-1', 'One', '', 'Cat', 'pcs']);
      ws.addRow([]);
      ws.addRow(['', '   ', null]);
      ws.addRow(['A-2', 'Two', '', 'Cat', 'pcs']);
    });
    const out = await readWorkbook(buf, ITEMS, []);
    expect(out.rows.map((r) => r.row)).toEqual([3, 6]);
    expect(out.issues).toEqual([]);
  });

  it('warns EXAMPLE_ROW_EDITED when the skipped example row was changed, and never imports it', async () => {
    const buf = await book((ws) => {
      ws.addRow(HEADERS);
      ws.addRow([EXAMPLE_MARKER, 'My real item', ...ITEMS.columns.slice(2).map((c) => c.example)]);
      ws.addRow(['A-1', 'One', '', 'Cat', 'pcs']);
    });
    const out = await readWorkbook(buf, ITEMS, []);
    expect(out.rows.map((r) => r.row)).toEqual([3]);
    expect(out.issues).toEqual([
      expect.objectContaining({ row: 2, code: 'EXAMPLE_ROW_EDITED', severity: 'WARNING', detail: { columns: ['nameEn'] } }),
    ]);
  });

  it('turns a formula cell into { t: "f" }, never its cached result, and a Date cell into its UTC day', async () => {
    const buf = await book((ws) => {
      ws.addRow(MOVEMENTS.columns.map((c) => bilingualHeader(c)));
      ws.addRow([new Date(Date.UTC(2026, 7, 21)), 'RECEIPT', 'CEM-001', { formula: '2*5', result: 10 }]);
      ws.addRow([45890, 'ISSUE', 'CEM-001', { sharedFormula: 'D2', result: 10 }]);
    });
    const out = await readWorkbook(buf, MOVEMENTS, []);
    expect(out.rows[0]!.cells.date).toEqual({ t: 'd', v: '2026-08-21' });
    expect(out.rows[0]!.cells.qty).toEqual({ t: 'f' });
    expect(out.rows[1]!.cells.date).toEqual({ t: 'n', v: 45890 });
    expect(out.rows[1]!.cells.qty).toEqual({ t: 'f' });
  });

  it('maps booleans, error values and hyperlinks to text, deliberately', async () => {
    const buf = await book((ws) => {
      ws.addRow(HEADERS);
      ws.addRow([
        { text: 'LNK-1', hyperlink: 'https://example.com' },
        { error: '#N/A' },
        'x',
        'Cat',
        'pcs',
        null,
        false,
      ]);
    });
    const out = await readWorkbook(buf, ITEMS, []);
    expect(out.rows[0]!.cells).toMatchObject({
      code: { t: 's', v: 'LNK-1' },
      nameEn: { t: 's', v: '#N/A' },
      tracksExpiry: { t: 's', v: 'false' },
    });
  });

  it('refuses a missing required column with IMPORT_TEMPLATE_MISMATCH naming it', async () => {
    const buf = await book((ws) => {
      ws.addRow(HEADERS.filter((_, i) => ITEMS.columns[i]!.key !== 'unit'));
      ws.addRow(['A-1', 'One', '', 'Cat']);
    });
    const r = await refusal(readWorkbook(buf, ITEMS, []));
    expect(r).toEqual({ code: ERROR_CODES.IMPORT_TEMPLATE_MISMATCH, status: 422, details: { missing: ['unit'] } });
  });

  describe('M17 (audit 11k): the template version cell', () => {
    const withVersion = (value: unknown) => async () =>
      book(
        (ws, wb) => {
          ws.addRow(HEADERS);
          ws.addRow(['A-1', 'One', '', 'Cat', 'pcs']);
          const hidden = wb.addWorksheet(TEMPLATE_VERSION_SHEET, { state: 'veryHidden' });
          hidden.getCell('A1').value = TEMPLATE_VERSION_KEY;
          if (value !== undefined) hidden.getCell('B1').value = value as ExcelJS.CellValue;
        },
      );

    it('a different version is refused as a template mismatch that names the version it found', async () => {
      const r = await refusal(readWorkbook(await withVersion(2)(), ITEMS, []));
      expect(r).toEqual({ code: ERROR_CODES.IMPORT_TEMPLATE_MISMATCH, status: 422, details: { version: '2', expected: 1 } });
      const text = await refusal(readWorkbook(await withVersion('0')(), ITEMS, []));
      expect(text.details).toEqual({ version: '0', expected: 1 });
    });

    it('is checked before the columns, so a newer template with other headers names the version, not the columns', async () => {
      const buf = await book((ws, wb) => {
        ws.addRow(['something', 'else']);
        const hidden = wb.addWorksheet(TEMPLATE_VERSION_SHEET, { state: 'veryHidden' });
        hidden.getCell('A1').value = TEMPLATE_VERSION_KEY;
        hidden.getCell('B1').value = 3;
      });
      expect((await refusal(readWorkbook(buf, ITEMS, []))).details).toEqual({ version: '3', expected: 1 });
    });

    it('version 1, as a number or as text, is accepted', async () => {
      for (const v of [1, '1', ' 1 ']) {
        expect((await readWorkbook(await withVersion(v)(), ITEMS, [])).rows).toHaveLength(1);
      }
    });

    it('no version cell at all (an older template, or a file made by hand) is accepted', async () => {
      const none = await book((ws) => {
        ws.addRow(HEADERS);
        ws.addRow(['A-1', 'One', '', 'Cat', 'pcs']);
      });
      expect((await readWorkbook(none, ITEMS, [])).rows).toHaveLength(1);
      // The sheet exists but the value is blank: still no version.
      expect((await readWorkbook(await withVersion(undefined)(), ITEMS, [])).rows).toHaveLength(1);
    });

    it('the version sheet is not data: it changes neither the rows nor rowsSha256', async () => {
      const plain = await book((ws) => {
        ws.addRow(HEADERS);
        ws.addRow(['A-1', 'One', '', 'Cat', 'pcs']);
      });
      const a = sheetRowsSha256(await loadWorkbook(plain), ITEMS);
      const b = sheetRowsSha256(await loadWorkbook(await withVersion(1)()), ITEMS);
      expect(b).toBe(a);
    });
  });

  it('Review Focus 1: the "how to fill" sheet moved first gives IMPORT_TEMPLATE_MISMATCH, not an empty import', async () => {
    const buf = await book(
      (ws) => {
        ws.addRow(HEADERS);
        ws.addRow(['A-1', 'One', '', 'Cat', 'pcs']);
      },
      {
        firstSheet: (wb) => {
          const guide = wb.addWorksheet('how to fill');
          guide.addRow(['Column', 'Required', 'Type', 'Help']);
          for (const c of ITEMS.columns) guide.addRow([bilingualHeader(c), c.required ? 'Yes' : 'No', c.type, c.helpEn]);
        },
      },
    );
    const r = await refusal(readWorkbook(buf, ITEMS, []));
    expect(r.code).toBe(ERROR_CODES.IMPORT_TEMPLATE_MISMATCH);
    expect(r.details).toEqual({ missing: ['code', 'category', 'unit'] });
  });

  it('refuses two headers naming one column with IMPORT_TEMPLATE_MISMATCH { duplicate }', async () => {
    const defs: ImportCustomDef[] = [{ key: 'brand', labelEn: 'Brand', labelAr: 'العلامة' }];
    const buf = await book((ws) => {
      ws.addRow([...HEADERS, 'code', bilingualCustomHeader(defs[0]!), 'Brand']);
      ws.addRow(['A-1', 'One', '', 'Cat', 'pcs']);
    });
    const r = await refusal(readWorkbook(buf, ITEMS, defs));
    expect(r).toEqual({ code: ERROR_CODES.IMPORT_TEMPLATE_MISMATCH, status: 422, details: { duplicate: ['code', 'brand'] } });
  });

  it('reads custom field columns into `custom`, apart from the built-in keys, even when a key repeats one', async () => {
    const defs: ImportCustomDef[] = [
      { key: 'brand', labelEn: 'Brand', labelAr: 'العلامة' },
      { key: 'notes', labelEn: 'Site notes', labelAr: '' },
    ];
    const buf = await book((ws) => {
      ws.addRow([...HEADERS, bilingualCustomHeader(defs[0]!), bilingualCustomHeader(defs[1]!)]);
      ws.addRow(['A-1', 'One', '', 'Cat', 'pcs', null, null, null, null, null, 'built-in notes', 'Acme', 'custom notes']);
    });
    const out = await readWorkbook(buf, ITEMS, defs);
    expect(out.rows[0]!.cells.notes).toEqual({ t: 's', v: 'built-in notes' });
    expect(out.rows[0]!.custom).toEqual({ brand: { t: 's', v: 'Acme' }, notes: { t: 's', v: 'custom notes' } });
  });

  it('keeps a custom field the file has no column for out of `custom`, so the rows depend only on the file', async () => {
    const buf = await book((ws) => {
      ws.addRow(HEADERS);
      ws.addRow(['A-1', 'One', '', 'Cat', 'pcs']);
    });
    const without = await readWorkbook(buf, ITEMS, []);
    const withDefs = await readWorkbook(buf, ITEMS, [{ key: 'brand', labelEn: 'Brand', labelAr: '' }]);
    expect(withDefs.rows[0]!.custom).toEqual({});
    expect(withDefs.rows).toEqual(without.rows);
  });

  it('lists unknown columns as UNKNOWN_COLUMN warnings on row 0 and ignores their cells', async () => {
    const buf = await book((ws) => {
      ws.addRow([...HEADERS, 'Colour', null]);
      ws.addRow(['A-1', 'One', '', 'Cat', 'pcs', null, null, null, null, null, null, 'red', 'stray']);
    });
    const out = await readWorkbook(buf, ITEMS, []);
    expect(out.unknownColumns).toEqual(['Colour', 'M']);
    expect(out.issues).toEqual([
      { row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING', value: 'Colour', detail: { column: 'L' } },
      { row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING', value: '', detail: { column: 'M' } },
    ]);
    expect(out.rows[0]!.cells).not.toHaveProperty('Colour');
  });

  it('skips the issue report\'s "Issues / المشاكل" column silently, with or without text under it', async () => {
    const buf = await book((ws) => {
      ws.addRow([...HEADERS, '  issues / المشاكل ', 'Colour']);
      ws.addRow(['A-1', 'One', '', 'Cat', 'pcs', null, null, null, null, null, null, 'Error - Code: Already exists', 'red']);
      ws.addRow(['A-2', 'Two', '', 'Cat', 'pcs']);
    });
    const out = await readWorkbook(buf, ITEMS, []);
    expect(out.unknownColumns).toEqual(['Colour']);
    expect(out.issues.map((i) => i.value)).toEqual(['Colour']);
    expect(out.rows.map((r) => r.cells['code'])).toEqual([{ t: 's', v: 'A-1' }, { t: 's', v: 'A-2' }]);
  });

  it(`refuses ${IMPORT_MAX_ROWS + 1} data rows with IMPORT_TOO_LARGE { rows, max }`, async () => {
    const buf = await book((ws) => {
      ws.addRow(HEADERS);
      ws.addRow([EXAMPLE_MARKER]);
      for (let i = 0; i < IMPORT_MAX_ROWS + 1; i++) ws.addRow([`C-${i}`, 'n', '', 'Cat', 'pcs']);
    });
    const r = await refusal(readWorkbook(buf, ITEMS, []));
    expect(r).toEqual({ code: ERROR_CODES.IMPORT_TOO_LARGE, status: 422, details: { rows: IMPORT_MAX_ROWS + 1, max: IMPORT_MAX_ROWS } });
  }, BIG_WORKBOOK_TIMEOUT_MS);

  it(`A2: exactly ${IMPORT_MAX_ROWS} rows plus the example row is accepted`, async () => {
    const buf = await book((ws) => {
      ws.addRow(HEADERS);
      ws.addRow([EXAMPLE_MARKER, ...ITEMS.columns.slice(1).map((c) => c.example)]);
      for (let i = 0; i < IMPORT_MAX_ROWS; i++) ws.addRow([`C-${i}`, 'n', '', 'Cat', 'pcs']);
    });
    expect((await readWorkbook(buf, ITEMS, [])).rows).toHaveLength(IMPORT_MAX_ROWS);
  }, BIG_WORKBOOK_TIMEOUT_MS);

  it('A2: a 200-row sheet formatted past row 5,000 counts only its non-blank rows', async () => {
    const buf = await book((ws) => {
      ws.addRow(HEADERS);
      for (let i = 0; i < 200; i++) ws.addRow([`C-${i}`, 'n', '', 'Cat', 'pcs']);
      for (let r = 202; r <= 6000; r++) {
        const row = ws.getRow(r);
        row.getCell(1).numFmt = '@';
        row.getCell(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
        row.getCell(3).value = '';
      }
    });
    const loaded = await loadWorkbook(buf);
    expect(loaded.rows).toHaveLength(200);
    expect((await readWorkbook(buf, ITEMS, [])).rows).toHaveLength(200);
  }, BIG_WORKBOOK_TIMEOUT_MS);

  it('Review Focus 4: a 1904 workbook reports date1904, and its Date cells keep their day', async () => {
    const buf = await book(
      (ws) => {
        ws.addRow(MOVEMENTS.columns.map((c) => bilingualHeader(c)));
        ws.addRow([new Date(Date.UTC(2026, 7, 21)), 'RECEIPT', 'CEM-001', 5]);
        ws.addRow([44428, 'RECEIPT', 'CEM-001', 5]);
      },
      { date1904: true },
    );
    const out = await readWorkbook(buf, MOVEMENTS, []);
    expect(out.date1904).toBe(true);
    expect(out.rows[0]!.cells.date).toEqual({ t: 'd', v: '2026-08-21' });
    // The serial is kept as a number; parseImportDate reads it in the 1904 system.
    expect(out.rows[1]!.cells.date).toEqual({ t: 'n', v: 44428 });
  });

  it('refuses a non-xlsx body, and a zip that is not a workbook, with IMPORT_FILE_INVALID', async () => {
    expect(await refusal(loadWorkbook(Buffer.from('code,name\nA-1,One\n')))).toMatchObject({ code: ERROR_CODES.IMPORT_FILE_INVALID, status: 422 });
    // "PK" magic but garbage after it.
    expect(await refusal(loadWorkbook(Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(64, 1)])))).toMatchObject({
      code: ERROR_CODES.IMPORT_FILE_INVALID,
    });
  });
});

describe('sheetRowsSha256 (A1, Rulings F-8, F-8b)', () => {
  const hashOf = async (fill: (ws: ExcelJS.Worksheet) => void) => sheetRowsSha256(await loadWorkbook(await book(fill)), ITEMS);
  const base = (ws: ExcelJS.Worksheet) => {
    ws.addRow([...HEADERS, 'Colour']);
    ws.addRow([EXAMPLE_MARKER, ...ITEMS.columns.slice(1).map((c) => c.example)]);
    ws.addRow(['CEM-001', 'Cement', '', 'Cement', 'bag', 20, 'no', null, null, null, null, 'red']);
    ws.addRow(['TIL-002', '', 'بلاط', 'Tiles', 'box', '١٢٠٠', true, '60x60', 4, 1.44, 'note', '']);
  };

  it('ignores the example row, blank rows, row numbers, formatted empty columns and the issue report column', async () => {
    const h = await hashOf(base);
    // No example row, a blank row between the data rows, and a formatted column with nothing in it.
    expect(
      await hashOf((ws) => {
        ws.addRow([...HEADERS, 'Colour']);
        ws.addRow(['CEM-001', 'Cement', '', 'Cement', 'bag', 20, 'no', null, null, null, null, 'red']);
        ws.addRow([]);
        ws.addRow(['TIL-002', '', 'بلاط', 'Tiles', 'box', '١٢٠٠', true, '60x60', 4, 1.44, 'note', '']);
        ws.getColumn(HEADERS.length + 4).width = 40;
        ws.getCell(1, HEADERS.length + 4).style = { font: { bold: true } };
      }),
    ).toBe(h);
    // The issue report's trailing column, with text in it.
    expect(
      await hashOf((ws) => {
        base(ws);
        ws.getCell(1, HEADERS.length + 2).value = ISSUES_HEADER;
        ws.getCell(3, HEADERS.length + 2).value = 'Warning - something';
      }),
    ).toBe(h);
  });

  it('changes with any built-in cell', async () => {
    const h = await hashOf(base);
    expect(await hashOf((ws) => (base(ws), (ws.getCell(4, 6).value = 1200)))).not.toBe(h);
    expect(await hashOf((ws) => (base(ws), (ws.getCell(3, 2).value = 'Cement 50kg')))).not.toBe(h);
  });

  it('F-8b: header shape does not count: language, the * marker, column order, absent optional columns', async () => {
    // Only code, nameEn, category, unit, minQty carry values in this variant.
    const rows = [
      { code: 'CEM-001', nameEn: 'Cement', category: 'Cement', unit: 'bag', minQty: 20 },
      { code: 'TIL-002', nameEn: 'Tiles', category: 'Tiles', unit: 'box', minQty: 5 },
    ];
    const write = (headerOf: (key: string) => string, keys: string[]) => (ws: ExcelJS.Worksheet) => {
      ws.addRow(keys.map(headerOf));
      for (const r of rows) ws.addRow(keys.map((k) => (r as Record<string, unknown>)[k] ?? null));
    };
    const label = (k: string) => ITEMS.columns.find((c) => c.key === k)!;
    const h = await hashOf(write((k) => bilingualHeader(label(k)), ITEMS.columns.map((c) => c.key)));
    expect(await hashOf(write((k) => label(k).labelEn, ['minQty', 'unit', 'category', 'nameEn', 'code']))).toBe(h);
    expect(await hashOf(write((k) => k, ['code', 'nameEn', 'category', 'unit', 'minQty']))).toBe(h);
  });

  it('F-8b: custom and unknown columns are left out, so files differing only there hash the same (documented)', async () => {
    const h = await hashOf(base);
    expect(await hashOf((ws) => (base(ws), (ws.getCell(3, HEADERS.length + 1).value = 'blue')))).toBe(h);
    expect(await hashOf((ws) => (base(ws), (ws.getCell(1, HEADERS.length + 1).value = 'Color')))).toBe(h);
    expect(await hashOf((ws) => (base(ws), (ws.getCell(4, HEADERS.length + 3).value = 'x')))).toBe(h);
    // A custom field column ("<ar> / <en> [key]") with different values.
    const custom = (v: string) => (ws: ExcelJS.Worksheet) => {
      base(ws);
      ws.getCell(1, HEADERS.length + 2).value = bilingualCustomHeader({ key: 'brand', labelEn: 'Brand', labelAr: 'العلامة' });
      ws.getCell(3, HEADERS.length + 2).value = v;
    };
    expect(await hashOf(custom('Lafarge'))).toBe(await hashOf(custom('Bamburi')));
  });

  it('F-8b: a file with English-only headers, reordered columns and an unknown column hashes as its own issue report', async () => {
    const keys = ['unit', 'code', 'category', 'nameEn', 'minQty', 'nameAr'];
    const buf = await book((ws) => {
      ws.addRow([...keys.map((k) => ITEMS.columns.find((c) => c.key === k)!.labelEn), 'Colour']);
      ws.addRow(['bag', 'CEM-001', 'Cement', 'Cement', 20, null, 'red']);
      ws.addRow(['box', 'TIL-002', 'Tiles', '', '1,20', 'بلاط', 'blue']);
    });
    const read = await readWorkbook(buf, ITEMS, []);
    const report = await writeIssuesWorkbook(
      { kind: 'ITEMS', rows: read.rows, issues: [{ row: 3, column: 'minQty', code: 'INVALID_NUMBER', severity: 'ERROR', value: '1,20' }] },
      ITEMS,
      'en',
    );
    expect(sheetRowsSha256(await loadWorkbook(report), ITEMS)).toBe(sheetRowsSha256(await loadWorkbook(buf), ITEMS));
  });
});
