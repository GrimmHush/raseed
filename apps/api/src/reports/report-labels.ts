import { Locale, ReportId, type LocaleValue, type ReportIdValue } from '@raseed/shared';

/**
 * The API-side label catalogue for reports (D-030): titles, column labels and the few words a
 * row carries (flags, subtotal, sections). Resolved on the server in the requesting user's
 * language, so the PDF and Excel renderers need no web code. Both languages must have every key;
 * the `satisfies` below makes a missing Arabic key a compile error.
 */
const en = {
  titles: {
    [ReportId.STOCK_ON_HAND]: 'Stock on hand',
    [ReportId.STOCK_VALUATION]: 'Stock valuation',
    [ReportId.MOVERS]: 'Fast and slow movers',
    [ReportId.CONSUMPTION]: 'Consumption by project, block and element',
    [ReportId.PLAN_VS_ACTUAL]: 'Plan vs actual',
    [ReportId.TRANSFERS]: 'Transfers',
    [ReportId.RETURNS]: 'Returns',
    [ReportId.AUDIT_LOG]: 'Audit log',
  } satisfies Record<ReportIdValue, string>,
  columns: {
    code: 'Code',
    name: 'Item',
    unit: 'Unit',
    qty: 'Quantity',
    avgCost: 'Average cost',
    value: 'Value',
    minQty: 'Minimum',
    belowMin: 'Below minimum',
    inTransitQty: 'In transit',
    category: 'Category',
    rank: 'Rank',
    issues: 'Issues',
    issuedQty: 'Issued quantity',
    issuedValue: 'Issued value',
    stockQty: 'Stock now',
    project: 'Project',
    block: 'Block',
    element: 'Element',
    returnedQty: 'Returned quantity',
    netQty: 'Net quantity',
    returnedValue: 'Returned value',
    netValue: 'Net value',
  },
  words: {
    belowMin: 'Below minimum',
    subtotal: 'Subtotal',
    fast: 'Fast movers',
    slow: 'Slow movers',
  },
};

export type ReportLabels = typeof en;
export type ColumnKey = keyof ReportLabels['columns'];

const ar: ReportLabels = {
  titles: {
    [ReportId.STOCK_ON_HAND]: 'المخزون الحالي',
    [ReportId.STOCK_VALUATION]: 'تقييم المخزون',
    [ReportId.MOVERS]: 'الأصناف سريعة وبطيئة الحركة',
    [ReportId.CONSUMPTION]: 'الاستهلاك حسب المشروع والبلوك والعنصر',
    [ReportId.PLAN_VS_ACTUAL]: 'المخطط مقابل الفعلي',
    [ReportId.TRANSFERS]: 'التحويلات',
    [ReportId.RETURNS]: 'المرتجعات',
    [ReportId.AUDIT_LOG]: 'سجل التدقيق',
  },
  columns: {
    code: 'الكود',
    name: 'الصنف',
    unit: 'الوحدة',
    qty: 'الكمية',
    avgCost: 'متوسط التكلفة',
    value: 'القيمة',
    minQty: 'الحد الأدنى',
    belowMin: 'أقل من الحد الأدنى',
    inTransitQty: 'قيد النقل',
    category: 'الفئة',
    rank: 'الترتيب',
    issues: 'عدد مرات الصرف',
    issuedQty: 'الكمية المصروفة',
    issuedValue: 'قيمة المصروف',
    stockQty: 'المخزون الحالي',
    project: 'المشروع',
    block: 'البلوك',
    element: 'العنصر',
    returnedQty: 'الكمية المرتجعة',
    netQty: 'صافي الكمية',
    returnedValue: 'قيمة المرتجع',
    netValue: 'صافي القيمة',
  },
  words: {
    belowMin: 'أقل من الحد الأدنى',
    subtotal: 'المجموع الفرعي',
    fast: 'الأصناف سريعة الحركة',
    slow: 'الأصناف بطيئة الحركة',
  },
};

const CATALOGUE: Record<LocaleValue, ReportLabels> = {
  [Locale.EN]: en,
  [Locale.AR]: ar,
};

export function reportLabels(locale: LocaleValue): ReportLabels {
  return CATALOGUE[locale];
}

/** A user's stored locale as a catalogue key; anything unrecognised reads as Arabic, the product default. */
export function toLocale(value: string | null | undefined): LocaleValue {
  return value === Locale.EN ? Locale.EN : Locale.AR;
}

/**
 * HANDOVER section 12: the name in the reader's language, falling back to the other one (and to
 * the code when an item has neither, which the catalog allows only transiently).
 */
export function localName(
  locale: LocaleValue,
  names: { nameEn: string | null; nameAr: string | null },
  fallback: string | null = null,
): string | null {
  return (locale === Locale.AR ? (names.nameAr ?? names.nameEn) : (names.nameEn ?? names.nameAr)) ?? fallback;
}
