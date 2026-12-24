import ExcelJS from 'exceljs';
import {
  bilingualCustomHeader,
  bilingualHeader,
  EXAMPLE_MARKER,
  IMPORT_MAX_ROWS,
  IMPORT_TEMPLATE_VERSION,
  IMPORT_TEMPLATES,
  TEMPLATE_VERSION_KEY,
  TEMPLATE_VERSION_SHEET,
  type ImportColumnType,
  type ImportCustomDef,
  type ImportKindValue,
  type LocaleValue,
} from '@raseed/shared';

/** A custom field column as the template describes it. `type` and `required` feed the guide sheet only. */
export interface TemplateCustomDef extends ImportCustomDef {
  type?: string;
  required?: boolean;
}

export const DATA_SHEET = 'data';
export const GUIDE_SHEET = 'how to fill';
/** The hidden sheet the list validations read their values from. */
export const LISTS_SHEET = '_lists';

/** The company's own values the template offers as dropdowns (M17, audit 11j). */
export interface TemplateLists {
  units?: readonly string[];
  categories?: readonly string[];
}

/** At most this many values per list: a hidden column of a few hundred is a dropdown, not a catalog. */
const MAX_LIST_VALUES = 1000;

const WORDS = {
  en: {
    column: 'Column',
    required: 'Required',
    type: 'Type',
    help: 'How to fill',
    yes: 'Yes',
    no: 'No',
    custom: 'Custom field of your company.',
    types: { text: 'Text', decimal: 'Number', int: 'Whole number', date: 'Date', bool: 'Yes / no', enum: 'One of the listed values' } as Record<ImportColumnType, string>,
    rules: [
      'Fill one row per record, starting on row 3. The grey example row is never imported; leave it or delete it.',
      'Do not rename, reorder or remove the header row. Extra columns are ignored and listed as a warning.',
      'Dates are day first: 21/8/2026, 21-8-26 or 2026-08-21. A date cell typed in Excel is also accepted.',
      'Numbers may use Western or Arabic digits and commas between thousands (1,200.5). A comma as the decimal mark is refused.',
      'Formulas are refused: paste values instead.',
      'At most 5,000 rows and 5 MB per file. Nothing is saved until you confirm the preview.',
    ],
  },
  ar: {
    column: 'العمود',
    required: 'مطلوب',
    type: 'النوع',
    help: 'طريقة التعبئة',
    yes: 'نعم',
    no: 'لا',
    custom: 'حقل مخصص لشركتك.',
    types: { text: 'نص', decimal: 'رقم', int: 'عدد صحيح', date: 'تاريخ', bool: 'نعم / لا', enum: 'إحدى القيم المذكورة' } as Record<ImportColumnType, string>,
    rules: [
      'املأ صفًا واحدًا لكل سجل، بدءًا من الصف 3. صف المثال الرمادي لا يُستورد أبدًا؛ اتركه أو احذفه.',
      'لا تغيّر صف العناوين ولا ترتيبه ولا تحذف منه. الأعمدة الإضافية تُتجاهل وتظهر كتحذير.',
      'التواريخ باليوم أولًا: 21/8/2026 أو 21-8-26 أو 2026-08-21. خلية التاريخ المكتوبة في إكسل مقبولة أيضًا.',
      'الأرقام بالأرقام الغربية أو العربية، مع فاصلة بين الآلاف (1,200.5). الفاصلة كعلامة عشرية مرفوضة.',
      'الصيغ مرفوضة: الصق القيم بدلًا منها.',
      'بحد أقصى 5,000 صف و5 ميغابايت لكل ملف. لا يُحفظ شيء قبل تأكيد المعاينة.',
    ],
  },
} as const;

const GREY = 'FF808080';

/** `import-items.xlsx`, `import-opening-balances.xlsx`, ... */
export function templateFileName(kind: ImportKindValue): string {
  return `import-${kind.toLowerCase().replace(/_/g, '-')}.xlsx`;
}

/**
 * The template workbook (D-040). Sheet 1 `data`: the bilingual header (bold, frozen; required
 * columns marked `*`), the example row (first cell EXAMPLE_MARKER, grey italic), then the company's
 * active custom fields as `"<labelAr> / <labelEn> [<key>]"` columns (A6). Sheet 2 `how to fill`:
 * one line per column in the downloader's language, then the date and number rules. Right-to-left
 * for Arabic; the header is bilingual either way. Text columns are formatted as text, so a code like
 * `001` keeps its zeros.
 *
 * M17 (audit 11j, 11k): the enum columns (movement type, return reason) and, for ITEMS, the unit and
 * category columns are dropdowns over the data rows, their values on a hidden sheet (`_lists`). A
 * dropdown only warns on a value outside it: a new unit or category is allowed. A hidden sheet
 * (`_raseed`) holds `_raseed_template_version` and its number, which the reader checks.
 */
export async function writeTemplate(
  kind: ImportKindValue,
  opts: { locale: LocaleValue; customDefs: readonly TemplateCustomDef[]; lists?: TemplateLists },
): Promise<Buffer> {
  const template = IMPORT_TEMPLATES[kind];
  const rtl = opts.locale === 'ar';
  const w = WORDS[opts.locale];
  const view = rtl ? { rightToLeft: true } : {};
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Raseed Stock';

  const ws = wb.addWorksheet(DATA_SHEET, { views: [{ state: 'frozen', ySplit: 1, ...view }] });
  const headers = [...template.columns.map((c) => bilingualHeader(c)), ...opts.customDefs.map((d) => bilingualCustomHeader(d))];
  ws.columns = headers.map((h, i) => {
    const c = template.columns[i];
    return {
      width: Math.min(Math.max(h.length + 4, 14), 48),
      ...(c && c.type === 'text' ? { style: { numFmt: '@' } } : {}),
    };
  });
  const head = ws.getRow(1);
  head.values = headers;
  head.font = { bold: true };

  const example = ws.getRow(2);
  example.values = [EXAMPLE_MARKER, ...template.columns.slice(1).map((c) => c.example), ...opts.customDefs.map(() => '')];
  for (let i = 1; i <= headers.length; i++) example.getCell(i).font = { italic: true, color: { argb: GREY } };

  const guide = wb.addWorksheet(GUIDE_SHEET, { views: [view] });
  guide.columns = [{ width: 40 }, { width: 12 }, { width: 22 }, { width: 90 }];
  const guideHead = guide.addRow([w.column, w.required, w.type, w.help]);
  guideHead.font = { bold: true };
  for (const c of template.columns) {
    const values = c.type === 'enum' && c.enumValues ? ` (${c.enumValues.join(', ')})` : '';
    guide.addRow([bilingualHeader(c), c.required ? w.yes : w.no, w.types[c.type] + values, rtl ? c.helpAr : c.helpEn]);
  }
  for (const d of opts.customDefs) {
    guide.addRow([bilingualCustomHeader(d), d.required ? w.yes : w.no, d.type ?? '', w.custom]);
  }
  guide.addRow([]);
  for (const rule of w.rules) guide.addRow([rule]);

  addLists(wb, ws, kind, opts.lists ?? {});

  const version = wb.addWorksheet(TEMPLATE_VERSION_SHEET, { state: 'veryHidden' });
  version.getCell('A1').value = TEMPLATE_VERSION_KEY;
  version.getCell('B1').value = IMPORT_TEMPLATE_VERSION;

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * exceljs writes and keeps a validation per address string, so a range key ("E2:E5001") is one entry
 * in the file; its typings only expose the per-cell `dataValidation`, so the range form is typed here.
 */
interface RangeValidations {
  dataValidations: { add(range: string, validation: ExcelJS.DataValidation): void };
}

/** A column letter for a 1-based column number. */
function letter(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/**
 * The dropdowns of the data sheet: each list column's values go down a column of the hidden `_lists`
 * sheet, and the validation over rows 2 to `IMPORT_MAX_ROWS + 1` points at that range. Text is written
 * as a string cell, never a formula. A list with no values gets no validation.
 */
function addLists(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, kind: ImportKindValue, lists: TemplateLists): void {
  const template = IMPORT_TEMPLATES[kind];
  const columns: { index: number; values: readonly string[] }[] = [];
  template.columns.forEach((c, i) => {
    let values: readonly string[] = [];
    if (c.type === 'enum' && c.enumValues) values = c.enumValues;
    else if (kind === 'ITEMS' && c.key === 'unit') values = lists.units ?? [];
    else if (kind === 'ITEMS' && c.key === 'category') values = lists.categories ?? [];
    const kept = Array.from(new Set(values.filter((v) => v !== ''))).slice(0, MAX_LIST_VALUES);
    if (kept.length > 0) columns.push({ index: i + 1, values: kept });
  });
  if (columns.length === 0) return;

  const sheet = wb.addWorksheet(LISTS_SHEET, { state: 'veryHidden' });
  columns.forEach(({ index, values }, n) => {
    const col = letter(n + 1);
    values.forEach((v, r) => {
      sheet.getCell(r + 1, n + 1).value = v;
    });
    const range = `'${LISTS_SHEET}'!$${col}$1:$${col}$${values.length}`;
    const target = letter(index);
    (ws as unknown as RangeValidations).dataValidations.add(`${target}2:${target}${IMPORT_MAX_ROWS + 1}`, {
      type: 'list',
      allowBlank: true,
      formulae: [range],
      showErrorMessage: true,
      errorStyle: 'warning',
    });
  });
}
