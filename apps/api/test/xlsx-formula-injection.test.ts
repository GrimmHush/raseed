import ExcelJS from 'exceljs';
import { bilingualCustomHeader, IMPORT_TEMPLATES, type ImportCell, type ImportIssue } from '@raseed/shared';
import { renderExcel } from '../src/reports/excel.renderer';
import { itemCardReport } from '../src/reports/pdf/item-card.view';
import type { ReportResult } from '../src/reports/report.types';
import { FILE_ISSUES_SHEET, writeIssuesWorkbook } from '../src/imports/workbook/write-issues';
import { DATA_SHEET, GUIDE_SHEET, writeTemplate, type TemplateCustomDef } from '../src/imports/workbook/write-template';
import type { ParsedRow } from '../src/imports/pipeline/types';
import { FullExportService } from '../src/platform/full-export.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import type { TenantDb } from '../src/tenancy/tenant.extension';

/**
 * M14-l (audit-10 items 18 and 43): every xlsx the API writes puts user text in a STRING cell, never a
 * formula, and writes it unchanged: no `'` prefix (it would corrupt the issue-report round trip). One
 * table over the writers; each puts every payload into each of its user-text sinks, and the saved
 * workbook is reloaded with exceljs and read cell by cell.
 */
const PAYLOADS = ['=HYPERLINK("http://evil","x")', '+1', '-1', '@SUM(1)', '\t=1+1', '\r=1+1'] as const;

/** XML text normalises a bare CR to LF when the workbook is read back (exceljs writes it raw); the cell is still a string. */
const asRead = (payload: string): string => payload.replace(/\r/g, '\n');

interface Sink {
  sheet: string;
  /** An A1 address, or a header text in row 1 plus the data row. */
  cell: string | { header: string; row: number };
  expected: string;
}

interface WriterCase {
  name: string;
  write: () => Promise<{ buffer: Buffer; sinks: Sink[] }>;
}

const s = (v: string): ImportCell => ({ t: 's', v });

// ---- 1. reports/excel.renderer.ts: text cells and the notes below the data ----
const reportCase: WriterCase = {
  name: 'report xlsx (reports/excel.renderer.ts)',
  write: async () => {
    const result: ReportResult = {
      id: 'STOCK_VALUATION',
      title: 'Stock valuation',
      filters: { from: null, to: null, projectId: null, projectName: null },
      generatedAt: '2026-12-14T10:00:00.000Z',
      locale: 'en',
      columns: [
        { key: 'name', label: 'Item', kind: 'text' },
        { key: 'note', label: 'Note', kind: 'text' },
      ],
      rows: PAYLOADS.map((p) => ({ rowKind: 'ITEM', name: p, note: p })),
      provisional: false,
      notes: [...PAYLOADS],
    };
    const firstNote = PAYLOADS.length + 3; // header, the rows, one blank row
    return {
      buffer: await renderExcel(result),
      sinks: PAYLOADS.flatMap((p, i) => [
        { sheet: 'Stock valuation', cell: `A${i + 2}`, expected: p },
        { sheet: 'Stock valuation', cell: `B${i + 2}`, expected: p },
        { sheet: 'Stock valuation', cell: `A${firstNote + i}`, expected: p },
      ]),
    };
  },
};

// ---- 1b. the item card workbook (M15 Task 16, C28): project names on the consolidated card, and the item line below the data ----
const itemCardCase: WriterCase = {
  name: 'item card xlsx (reports/pdf/item-card.view.ts through reports/excel.renderer.ts)',
  write: async () => {
    const zero = { qty: '0', avgCost: '0', value: '0' };
    const item = { code: PAYLOADS[0], nameEn: PAYLOADS[1], nameAr: null, unit: PAYLOADS[3] };
    const report = itemCardReport({
      card: {
        rows: PAYLOADS.map((p, i) => ({
          type: 'RECEIPT',
          direction: 'IN',
          projectId: `project-${i}`,
          qty: '1',
          unitCost: '1',
          totalValue: '1',
          occurredAt: '2026-12-14T09:00:00.000Z',
          voided: false,
          inBalance: true,
          negative: false,
          pricePending: false,
          voidReason: null,
          // Typed by a person, and printed in the flags column (D-222).
          reason: p,
          returnReason: null,
          returnNote: null,
          supplier: null,
          docNo: null,
          block: null,
          floor: null,
          apartment: null,
          element: null,
          supervisor: null,
          // A company's own field name leads the Details cell (D-237).
          customFields: { k: 'v' },
          runningBalance: { qty: String(i + 1), avgCost: '1', value: String(i + 1) },
        })),
        openingBalance: zero,
        balance: { qty: '6', avgCost: '1', value: '6', provisional: false },
      },
      item,
      filters: { from: null, to: null, projectId: null, projectName: null },
      projectNames: new Map(PAYLOADS.map((p, i) => [`project-${i}`, p])),
      customFields: [{ id: 'd', entity: 'MOVEMENT', key: 'k', labelEn: PAYLOADS[0]!, labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0 }],
      locale: 'en',
      timezone: 'Africa/Nairobi',
      generatedAt: '2026-12-14T10:00:00.000Z',
    });
    // The header, the rows, a blank row, the closing balance, a blank row, then the item line.
    const itemLine = PAYLOADS.length + 5;
    const flags = String.fromCharCode(65 + report.columns.findIndex((c) => c.key === 'flags'));
    return {
      buffer: await renderExcel(report),
      sinks: [
        ...PAYLOADS.map((p, i) => ({ sheet: 'Item card', cell: `B${i + 2}`, expected: p })),
        ...PAYLOADS.map((p, i) => ({ sheet: 'Item card', cell: `${flags}${i + 2}`, expected: p })),
        { sheet: 'Item card', cell: `A${itemLine}`, expected: `${item.code} · ${item.nameEn} (${item.unit})` },
      ],
    };
  },
};

// ---- 2. imports/workbook/write-issues.ts: stored text cells, custom cells and headers, the file-issues value ----
const ITEMS = IMPORT_TEMPLATES.ITEMS;
const textCols = ITEMS.columns.map((c, i) => ({ key: c.key, col: i + 1, text: c.type === 'text' })).filter((c) => c.text);
const customDefs: TemplateCustomDef[] = PAYLOADS.map((p, i) => ({ key: `f${i}`, labelEn: `Field ${i}`, labelAr: p, type: p }));
const colLetter = (n: number): string => (n <= 26 ? String.fromCharCode(64 + n) : colLetter(Math.floor((n - 1) / 26)) + colLetter(((n - 1) % 26) + 1));

const issuesCase: WriterCase = {
  name: 'import issue report (imports/workbook/write-issues.ts)',
  write: async () => {
    const rows: ParsedRow[] = PAYLOADS.map((p, i) => ({
      row: i + 3,
      cells: Object.fromEntries(ITEMS.columns.map((c) => [c.key, c.type === 'text' ? s(p) : null])),
      custom: Object.fromEntries(customDefs.map((d) => [d.key, s(p)])),
    }));
    const issues: ImportIssue[] = PAYLOADS.map((p) => ({ row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING', value: p }));
    const firstCustom = ITEMS.columns.length + 1;
    return {
      buffer: await writeIssuesWorkbook({ kind: 'ITEMS', rows, issues, customDefs }, ITEMS, 'en'),
      sinks: [
        ...PAYLOADS.flatMap((p, i) => [
          ...textCols.map((c) => ({ sheet: DATA_SHEET, cell: `${colLetter(c.col)}${i + 3}`, expected: p })),
          ...customDefs.map((_, j) => ({ sheet: DATA_SHEET, cell: `${colLetter(firstCustom + j)}${i + 3}`, expected: p })),
          { sheet: FILE_ISSUES_SHEET, cell: `D${i + 2}`, expected: p },
        ]),
        ...customDefs.map((d, j) => ({ sheet: DATA_SHEET, cell: `${colLetter(firstCustom + j)}1`, expected: bilingualCustomHeader(d) })),
      ],
    };
  },
};

// ---- 3. imports/workbook/write-template.ts: the company's custom fields, on the data header and the guide ----
const templateCase: WriterCase = {
  name: 'import template (imports/workbook/write-template.ts)',
  write: async () => {
    const firstCustom = ITEMS.columns.length + 1;
    const firstGuide = ITEMS.columns.length + 2; // the guide's header row, then one row per template column
    return {
      buffer: await writeTemplate('ITEMS', { locale: 'en', customDefs }),
      sinks: customDefs.flatMap((d, j) => [
        { sheet: DATA_SHEET, cell: `${colLetter(firstCustom + j)}1`, expected: bilingualCustomHeader(d) },
        { sheet: GUIDE_SHEET, cell: `A${firstGuide + j}`, expected: bilingualCustomHeader(d) },
        { sheet: GUIDE_SHEET, cell: `C${firstGuide + j}`, expected: PAYLOADS[j]! },
      ]),
    };
  },
};

// ---- 4. platform/full-export.service.ts: plain text, a list column and a custom field value ----
const fullExportCase: WriterCase = {
  name: 'full export (platform/full-export.service.ts)',
  write: async () => {
    const items = PAYLOADS.map((p, i) => ({ id: `item-${i}`, code: p, nameAr: p, notes: p, customFields: { brand: p } }));
    const assets = PAYLOADS.map((p, i) => ({ id: `asset-${i}`, name: p, serialNumbers: [p] }));
    const delegate = (rows: Record<string, unknown>[]) => ({ count: async () => rows.length, findMany: async () => rows });
    const db = new Proxy(
      {},
      {
        get: (_t, key) => {
          if (key === 'item') return delegate(items);
          if (key === 'asset') return delegate(assets);
          if (key === 'fieldDefinition') {
            // The ITEM custom-field lookup selects; the "Field definitions" sheet itself pages without a select.
            return {
              count: async () => 0,
              findMany: async (args: { select?: object }) => (args.select ? [{ key: 'brand', labelEn: 'Brand' }] : []),
            };
          }
          return delegate([]);
        },
      },
    ) as unknown as TenantDb;
    const buffer = await new FullExportService({} as PrismaService).writeWorkbook(db);
    return {
      buffer,
      sinks: PAYLOADS.flatMap((p, i) => [
        ...['Code', 'Name (Arabic)', 'Notes', 'Custom: Brand'].map((header) => ({ sheet: 'Items', cell: { header, row: i + 2 }, expected: p })),
        { sheet: 'Assets', cell: { header: 'Name', row: i + 2 }, expected: p },
        { sheet: 'Assets', cell: { header: 'Serial numbers', row: i + 2 }, expected: p },
      ]),
    };
  },
};

function locate(ws: ExcelJS.Worksheet, at: Sink['cell']): ExcelJS.Cell {
  if (typeof at === 'string') return ws.getCell(at);
  const header = ws.getRow(1);
  let col = 0;
  header.eachCell((c, n) => {
    if (c.value === at.header) col = n;
  });
  if (col === 0) throw new Error(`no column "${at.header}" on sheet ${ws.name}`);
  return ws.getRow(at.row).getCell(col);
}

describe('xlsx writers: user text is a string cell, never a formula (M14-l)', () => {
  it.each([reportCase, itemCardCase, issuesCase, templateCase, fullExportCase].map((c) => [c.name, c] as const))('%s', async (_name, writer) => {
    const { buffer, sinks } = await writer.write();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);

    // No cell anywhere in the workbook is a formula.
    const formulas: string[] = [];
    for (const ws of wb.worksheets) {
      ws.eachRow((row) =>
        row.eachCell((cell) => {
          if (cell.type === ExcelJS.ValueType.Formula || cell.formula !== undefined) formulas.push(`${ws.name}!${cell.address}`);
        }),
      );
    }
    expect(formulas).toEqual([]);

    // Every sink holds its payload as a string, unchanged: no `'` prefix, nothing dropped.
    expect(sinks.length).toBeGreaterThanOrEqual(PAYLOADS.length);
    const wrong = sinks
      .map((sink) => {
        const ws = wb.getWorksheet(sink.sheet);
        if (!ws) return `${sink.sheet}: no such sheet`;
        const cell = locate(ws, sink.cell);
        return cell.type === ExcelJS.ValueType.String && cell.value === asRead(sink.expected)
          ? null
          : `${sink.sheet}!${cell.address}: type ${cell.type}, value ${JSON.stringify(cell.value)}, want ${JSON.stringify(asRead(sink.expected))}`;
      })
      .filter((x): x is string => x !== null);
    expect(wrong).toEqual([]);
  });
});
