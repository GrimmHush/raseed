import ExcelJS from 'exceljs';
import {
  bilingualCustomHeader,
  bilingualHeader,
  EXAMPLE_MARKER,
  IMPORT_TEMPLATES,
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
 */
export async function writeTemplate(
  kind: ImportKindValue,
  opts: { locale: LocaleValue; customDefs: readonly TemplateCustomDef[] },
): Promise<Buffer> {
  const template = IMPORT_TEMPLATES[kind];
  const rtl = opts.locale === 'ar';
  const w = WORDS[opts.locale];
  const view = rtl ? { rightToLeft: true } : {};
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Raseed';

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

  return Buffer.from(await wb.xlsx.writeBuffer());
}
