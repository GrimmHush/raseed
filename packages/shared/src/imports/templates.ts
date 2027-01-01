import {
  ImportKind,
  MovementImportType,
  ReturnReason,
  type ImportKindValue,
  type MovementImportTypeValue,
} from '../enums';
import { cleanCellText } from './cell';

/**
 * The names a MOVEMENTS file may use for a type besides its code (D-041): the en and ar labels.
 * The four ledger types repeat the web's `movements.json` wording; ADJUSTMENT_IN and ADJUSTMENT_OUT
 * exist only in the import (an adjustment's direction is a column of its own elsewhere).
 */
export const MOVEMENT_IMPORT_TYPE_LABELS: Record<MovementImportTypeValue, { en: string; ar: string }> = {
  RECEIPT: { en: 'Receipt', ar: 'استلام' },
  ISSUE: { en: 'Issue', ar: 'صرف' },
  RETURN_FROM_SITE: { en: 'Return from site', ar: 'مرتجع من الموقع' },
  RETURN_TO_SUPPLIER: { en: 'Return to supplier', ar: 'مرتجع إلى المورد' },
  ADJUSTMENT_IN: { en: 'Adjustment in', ar: 'تسوية واردة' },
  ADJUSTMENT_OUT: { en: 'Adjustment out', ar: 'تسوية صادرة' },
};

export type ImportColumnType = 'text' | 'decimal' | 'int' | 'date' | 'bool' | 'enum';

export interface ImportColumn {
  key: string;
  labelEn: string;
  labelAr: string;
  required: boolean;
  type: ImportColumnType;
  /** Decimal places allowed (decimal columns). */
  dp?: number;
  /** Longest text, in characters (text columns). */
  max?: number;
  enumValues?: readonly string[];
  helpEn: string;
  helpAr: string;
  /** Written into the template's example row, as text the parser accepts for this column. */
  example: string;
}

export interface ImportTemplate {
  kind: ImportKindValue;
  /** The project is chosen at upload, not named in the file. */
  needsProject: boolean;
  columns: ImportColumn[];
}

/** First cell of the template's example row; a row starting with it is skipped (D-040). */
/** Header of the issue report's trailing column; the reader skips it silently. */
export const ISSUES_HEADER = 'Issues / المشاكل';

export const EXAMPLE_MARKER = 'EXAMPLE / مثال';

/**
 * M17 (audit 11k): the template's version. The writer puts it in a hidden sheet (`TEMPLATE_VERSION_SHEET`,
 * `TEMPLATE_VERSION_KEY` in A1, the number in B1); the reader refuses a different one and accepts none
 * (a template written before M17, or a file made by hand). Raise it only when a column changes meaning.
 */
export const IMPORT_TEMPLATE_VERSION = 1;
export const TEMPLATE_VERSION_SHEET = '_raseed';
export const TEMPLATE_VERSION_KEY = '_raseed_template_version';

const QTY_DP = 3;
const COST_DP = 4;

const col = (c: ImportColumn): ImportColumn => c;

const itemCode = (help: { en: string; ar: string }): ImportColumn =>
  col({
    key: 'itemCode', labelEn: 'Item code', labelAr: 'رمز الصنف', required: true, type: 'text', max: 50,
    helpEn: help.en, helpAr: help.ar, example: 'CEM-001',
  });

const ITEMS: ImportTemplate = {
  kind: ImportKind.ITEMS,
  needsProject: false,
  columns: [
    col({ key: 'code', labelEn: 'Item code', labelAr: 'رمز الصنف', required: true, type: 'text', max: 50,
      helpEn: 'Unique code. Stored in capitals. A code already in the catalog is refused. Leave it blank if your company uses automatic codes.',
      helpAr: 'رمز فريد. يُحفظ بأحرف كبيرة. الرمز الموجود في الدليل يُرفض. اتركه فارغًا إذا كانت شركتك تستخدم الرموز التلقائية.', example: 'CEM-001' }),
    col({ key: 'nameEn', labelEn: 'Name (English)', labelAr: 'الاسم (إنجليزي)', required: false, type: 'text', max: 120,
      helpEn: 'At least one of the two names is required.', helpAr: 'مطلوب اسم واحد على الأقل من الاسمين.', example: 'Portland cement 50kg' }),
    col({ key: 'nameAr', labelEn: 'Name (Arabic)', labelAr: 'الاسم (عربي)', required: false, type: 'text', max: 120,
      helpEn: 'At least one of the two names is required.', helpAr: 'مطلوب اسم واحد على الأقل من الاسمين.', example: 'أسمنت بورتلاندي 50 كجم' }),
    col({ key: 'category', labelEn: 'Category', labelAr: 'الفئة', required: true, type: 'text', max: 120,
      helpEn: 'Matched to an existing category by name. An unknown name creates a new category.',
      helpAr: 'تُطابق مع فئة موجودة بالاسم. الاسم غير المعروف ينشئ فئة جديدة.', example: 'Cement' }),
    col({ key: 'unit', labelEn: 'Unit', labelAr: 'الوحدة', required: true, type: 'text', max: 30,
      helpEn: 'Unit of measure, for example bag, m, pcs.', helpAr: 'وحدة القياس، مثل كيس أو متر أو قطعة.', example: 'bag' }),
    col({ key: 'minQty', labelEn: 'Minimum quantity', labelAr: 'الحد الأدنى', required: false, type: 'decimal', dp: QTY_DP,
      helpEn: 'Raises a low-stock alert below this quantity.', helpAr: 'ينبّه عند انخفاض الكمية عن هذا الحد.', example: '20' }),
    col({ key: 'tracksExpiry', labelEn: 'Tracks expiry', labelAr: 'له تاريخ صلاحية', required: false, type: 'bool',
      helpEn: 'Yes or no. Blank means no.', helpAr: 'نعم أو لا. الفارغ يعني لا.', example: 'No' }),
    col({ key: 'dimensions', labelEn: 'Dimensions', labelAr: 'الأبعاد', required: false, type: 'text', max: 120,
      helpEn: 'Free text, for example 60x60.', helpAr: 'نص حر، مثل 60x60.', example: '' }),
    col({ key: 'pcsPerBox', labelEn: 'Pieces per box', labelAr: 'القطع في الصندوق', required: false, type: 'int',
      helpEn: 'Whole number, for tiles and similar.', helpAr: 'عدد صحيح، للبلاط وما شابهه.', example: '' }),
    col({ key: 'm2PerBox', labelEn: 'Square metres per box', labelAr: 'المتر المربع في الصندوق', required: false, type: 'decimal', dp: QTY_DP,
      helpEn: 'Area one box covers.', helpAr: 'المساحة التي يغطيها الصندوق.', example: '' }),
    col({ key: 'notes', labelEn: 'Notes', labelAr: 'ملاحظات', required: false, type: 'text', max: 2000,
      helpEn: 'Free text.', helpAr: 'نص حر.', example: '' }),
  ],
};

const OPENING_BALANCES: ImportTemplate = {
  kind: ImportKind.OPENING_BALANCES,
  needsProject: true,
  columns: [
    itemCode({ en: 'An active item already in the catalog.', ar: 'صنف نشط موجود في الدليل.' }),
    col({ key: 'qty', labelEn: 'Quantity', labelAr: 'الكمية', required: true, type: 'decimal', dp: QTY_DP,
      helpEn: 'Quantity in stock on the opening day. Up to 3 decimals.', helpAr: 'الكمية في المخزون يوم الافتتاح. حتى 3 منازل عشرية.', example: '100' }),
    col({ key: 'unitCost', labelEn: 'Unit cost', labelAr: 'تكلفة الوحدة', required: true, type: 'decimal', dp: COST_DP,
      helpEn: 'Cost of one unit. Up to 4 decimals.', helpAr: 'تكلفة الوحدة الواحدة. حتى 4 منازل عشرية.', example: '12.5' }),
    col({ key: 'date', labelEn: 'Date', labelAr: 'التاريخ', required: false, type: 'date',
      helpEn: 'Day first, for example 21/8/2026. Blank means the day of the upload.',
      helpAr: 'اليوم أولًا، مثل 21/8/2026. الفارغ يعني يوم الرفع.', example: '21/8/2026' }),
  ],
};

const MOVEMENTS: ImportTemplate = {
  kind: ImportKind.MOVEMENTS,
  needsProject: true,
  columns: [
    col({ key: 'date', labelEn: 'Date', labelAr: 'التاريخ', required: true, type: 'date',
      helpEn: 'Day first, for example 21/8/2026.', helpAr: 'اليوم أولًا، مثل 21/8/2026.', example: '21/8/2026' }),
    col({ key: 'type', labelEn: 'Type', labelAr: 'النوع', required: true, type: 'enum',
      enumValues: Object.values(MovementImportType),
      helpEn: 'RECEIPT, ISSUE, RETURN_FROM_SITE, RETURN_TO_SUPPLIER, ADJUSTMENT_IN or ADJUSTMENT_OUT, or the English or Arabic name of the type. Transfers cannot be imported.',
      helpAr: 'RECEIPT أو ISSUE أو RETURN_FROM_SITE أو RETURN_TO_SUPPLIER أو ADJUSTMENT_IN أو ADJUSTMENT_OUT، أو اسم النوع بالعربية أو الإنجليزية. لا يمكن استيراد التحويلات.',
      example: 'RECEIPT' }),
    itemCode({ en: 'An active item already in the catalog.', ar: 'صنف نشط موجود في الدليل.' }),
    col({ key: 'qty', labelEn: 'Quantity', labelAr: 'الكمية', required: true, type: 'decimal', dp: QTY_DP,
      helpEn: 'Positive quantity. Up to 3 decimals.', helpAr: 'كمية موجبة. حتى 3 منازل عشرية.', example: '50' }),
    col({ key: 'unitPrice', labelEn: 'Unit price', labelAr: 'سعر الوحدة', required: false, type: 'decimal', dp: COST_DP,
      helpEn: 'Receipts only. A blank price leaves the receipt pending.', helpAr: 'للاستلام فقط. السعر الفارغ يبقي الاستلام معلقًا.', example: '12.5' }),
    col({ key: 'supplier', labelEn: 'Supplier', labelAr: 'المورّد', required: false, type: 'text', max: 200,
      helpEn: 'Receipts only.', helpAr: 'للاستلام فقط.', example: 'Al Noor Trading' }),
    col({ key: 'docNo', labelEn: 'Document number', labelAr: 'رقم المستند', required: false, type: 'text', max: 100,
      helpEn: 'Delivery note or invoice number.', helpAr: 'رقم إذن التسليم أو الفاتورة.', example: 'DN-1042' }),
    col({ key: 'expiryDate', labelEn: 'Expiry date', labelAr: 'تاريخ الصلاحية', required: false, type: 'date',
      helpEn: 'Receipts of items that track expiry.', helpAr: 'لاستلام الأصناف التي لها تاريخ صلاحية.', example: '' }),
    col({ key: 'block', labelEn: 'Block', labelAr: 'المبنى', required: false, type: 'text', max: 100,
      helpEn: 'Must be in the project list.', helpAr: 'يجب أن يكون في قائمة المشروع.', example: '' }),
    col({ key: 'floor', labelEn: 'Floor', labelAr: 'الطابق', required: false, type: 'text', max: 100,
      helpEn: 'Must be in the project list.', helpAr: 'يجب أن يكون في قائمة المشروع.', example: '' }),
    col({ key: 'apartment', labelEn: 'Apartment', labelAr: 'الشقة', required: false, type: 'text', max: 100,
      helpEn: 'Free text.', helpAr: 'نص حر.', example: '' }),
    col({ key: 'element', labelEn: 'Element', labelAr: 'العنصر', required: false, type: 'text', max: 100,
      helpEn: 'Must be in the project list.', helpAr: 'يجب أن يكون في قائمة المشروع.', example: '' }),
    col({ key: 'supervisor', labelEn: 'Supervisor', labelAr: 'المشرف', required: false, type: 'text', max: 200,
      helpEn: 'Issues only.', helpAr: 'للصرف فقط.', example: '' }),
    col({ key: 'returnReason', labelEn: 'Return reason', labelAr: 'سبب الإرجاع', required: false, type: 'enum',
      enumValues: Object.values(ReturnReason),
      helpEn: 'Returns only: EXCESS, DAMAGED, NOT_MATCHING_SPEC or OTHER.',
      helpAr: 'للإرجاع فقط: EXCESS أو DAMAGED أو NOT_MATCHING_SPEC أو OTHER.', example: '' }),
    col({ key: 'note', labelEn: 'Note', labelAr: 'ملاحظة', required: false, type: 'text', max: 500,
      helpEn: 'The adjustment reason, or the note for a return with reason OTHER.',
      helpAr: 'سبب التسوية، أو ملاحظة الإرجاع عندما يكون السبب OTHER.', example: '' }),
  ],
};

const ASSETS: ImportTemplate = {
  kind: ImportKind.ASSETS,
  needsProject: false,
  columns: [
    col({ key: 'name', labelEn: 'Name', labelAr: 'الاسم', required: true, type: 'text', max: 120,
      helpEn: 'Asset name. A repeated name is a warning, not an error.', helpAr: 'اسم الأصل. الاسم المكرر تحذير وليس خطأ.', example: 'Rotary hammer drill' }),
    col({ key: 'category', labelEn: 'Category', labelAr: 'الفئة', required: false, type: 'text', max: 80,
      helpEn: 'Free text.', helpAr: 'نص حر.', example: 'Power tools' }),
    col({ key: 'unitPrice', labelEn: 'Unit price', labelAr: 'سعر الوحدة', required: true, type: 'decimal', dp: COST_DP,
      helpEn: 'Price of one unit. Up to 4 decimals.', helpAr: 'سعر الوحدة الواحدة. حتى 4 منازل عشرية.', example: '450' }),
    col({ key: 'totalQty', labelEn: 'Total quantity', labelAr: 'الكمية الإجمالية', required: true, type: 'int',
      helpEn: 'Whole number of units owned, at most 1,000,000.', helpAr: 'عدد صحيح من الوحدات المملوكة، بحد أقصى 1,000,000.', example: '4' }),
    col({ key: 'serialNumbers', labelEn: 'Serial numbers', labelAr: 'الأرقام التسلسلية', required: false, type: 'text',
      helpEn: 'Separated by commas or semicolons.', helpAr: 'تُفصل بفاصلة أو فاصلة منقوطة.', example: '' }),
    col({ key: 'notes', labelEn: 'Notes', labelAr: 'ملاحظات', required: false, type: 'text', max: 1000,
      helpEn: 'Free text.', helpAr: 'نص حر.', example: '' }),
  ],
};

const PLAN_LINES: ImportTemplate = {
  kind: ImportKind.PLAN_LINES,
  needsProject: true,
  columns: [
    itemCode({ en: 'An item already in the catalog.', ar: 'صنف موجود في الدليل.' }),
    col({ key: 'block', labelEn: 'Block', labelAr: 'المبنى', required: false, type: 'text', max: 100,
      helpEn: 'Must be in the project list.', helpAr: 'يجب أن يكون في قائمة المشروع.', example: 'A' }),
    col({ key: 'element', labelEn: 'Element', labelAr: 'العنصر', required: false, type: 'text', max: 100,
      helpEn: 'Must be in the project list.', helpAr: 'يجب أن يكون في قائمة المشروع.', example: 'Slab' }),
    col({ key: 'plannedQty', labelEn: 'Planned quantity', labelAr: 'الكمية المخططة', required: true, type: 'decimal', dp: QTY_DP,
      helpEn: 'Greater than zero. Up to 3 decimals.', helpAr: 'أكبر من صفر. حتى 3 منازل عشرية.', example: '500' }),
  ],
};

/** One template per import kind (D-040, D-041). The writer, the parser and the guide all read this. */
export const IMPORT_TEMPLATES: Record<ImportKindValue, ImportTemplate> = {
  ITEMS,
  OPENING_BALANCES,
  MOVEMENTS,
  ASSETS,
  PLAN_LINES,
};

/** Row 1 text of a template column: "<labelAr> / <labelEn>", with " *" when required. */
export function bilingualHeader(c: Pick<ImportColumn, 'labelAr' | 'labelEn' | 'required'>): string {
  return `${c.labelAr} / ${c.labelEn}${c.required ? ' *' : ''}`;
}

export interface ImportCustomDef {
  key: string;
  labelEn: string;
  labelAr: string;
}

/** Row 1 text of a company custom field column (A6): "<labelAr> / <labelEn> [<key>]". A missing label falls back to the key. */
export function bilingualCustomHeader(d: ImportCustomDef): string {
  return `${d.labelAr || d.key} / ${d.labelEn || d.key} [${d.key}]`;
}

const norm = (s: string) => cleanCellText(s).replace(/\s+/g, ' ').toLowerCase();

/** Header text without a trailing required marker. */
const stripStar = (s: string) => norm(cleanCellText(s).replace(/\s*\*+\s*$/, ''));

/**
 * The column key a header cell names, or null (D-040, A6). Case-insensitive and trimmed, ignoring a trailing `*`.
 * A built-in column matches by its bilingual label, either label or its key; a custom field by the
 * bracketed key in "<labelAr> / <labelEn> [<key>]", or by either label, its bilingual form or its key.
 * Built-in columns are tried first, so a custom label cannot take a built-in column's name.
 */
export function matchHeader(text: string, template: ImportTemplate, customDefs: readonly ImportCustomDef[]): string | null {
  const h = stripStar(text);
  if (h === '') return null;
  for (const c of template.columns) {
    const names = [bilingualHeader({ ...c, required: false }), c.labelEn, c.labelAr, c.key];
    if (names.some((n) => norm(n) === h)) return c.key;
  }
  const bracket = /\[([^\]]+)\]\s*$/.exec(h);
  if (bracket) {
    const key = bracket[1]!.trim();
    return customDefs.find((d) => norm(d.key) === key)?.key ?? null;
  }
  for (const d of customDefs) {
    const names = [`${d.labelAr || d.key} / ${d.labelEn || d.key}`, d.labelEn, d.labelAr, d.key].filter((n) => n !== '');
    if (names.some((n) => norm(n) === h)) return d.key;
  }
  return null;
}
