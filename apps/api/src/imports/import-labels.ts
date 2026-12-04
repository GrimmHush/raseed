import { ImportIssueCode, type ImportIssueCodeValue, type LocaleValue } from '@raseed/shared';

/**
 * The words of every import issue code, in both languages, for the downloadable issue report (the
 * API writes it, so it needs its own copy). Task 6 adds the web's `imports.json` `issues.*` and a
 * parity test against these. Arabic uses Western digits, like the rest of the product.
 */
export const IMPORT_ISSUE_LABELS: Record<ImportIssueCodeValue, { en: string; ar: string }> = {
  REQUIRED: { en: 'Required value is missing', ar: 'قيمة مطلوبة ناقصة' },
  INVALID_NUMBER: { en: 'Not a valid number', ar: 'ليس رقمًا صالحًا' },
  INVALID_DATE: { en: 'Not a valid date', ar: 'ليس تاريخًا صالحًا' },
  AMBIGUOUS_DATE: { en: 'Ambiguous date: write it day first, like 21/8/2026', ar: 'تاريخ غير واضح: اكتبه باليوم أولًا مثل 21/8/2026' },
  DATE_IN_FUTURE: { en: 'Date is in the future', ar: 'التاريخ في المستقبل' },
  INVALID_VALUE: { en: 'Value is not accepted', ar: 'القيمة غير مقبولة' },
  TOO_LONG: { en: 'Text is too long', ar: 'النص أطول من المسموح' },
  FORMULA_NOT_ALLOWED: { en: 'Formulas are not allowed: paste the value instead', ar: 'الصيغ غير مسموحة: الصق القيمة بدلًا منها' },
  UNKNOWN_ITEM: { en: 'No item has this code', ar: 'لا يوجد صنف بهذا الرمز' },
  ITEM_INACTIVE: { en: 'The item is inactive', ar: 'الصنف غير فعّال' },
  DUPLICATE_IN_FILE: { en: 'Repeated in this file', ar: 'مكرر في هذا الملف' },
  ALREADY_EXISTS: { en: 'Already exists', ar: 'موجود مسبقًا' },
  TAG_NOT_IN_LIST: { en: 'Not in the project list', ar: 'ليس في قائمة المشروع' },
  CUSTOM_FIELD_INVALID: { en: 'Custom field value is not valid', ar: 'قيمة الحقل المخصص غير صحيحة' },
  NEGATIVE_BALANCE: { en: 'The balance goes below zero here', ar: 'الرصيد ينخفض إلى ما دون الصفر هنا' },
  DUPLICATE_NAME: { en: 'Same name appears more than once', ar: 'الاسم نفسه يظهر أكثر من مرة' },
  NEW_CATEGORY: { en: 'New category will be created', ar: 'سيتم إنشاء فئة جديدة' },
  ALREADY_IMPORTED: { en: 'A file with the same rows was already imported', ar: 'تم استيراد ملف بالصفوف نفسها من قبل' },
  EXAMPLE_ROW_EDITED: { en: 'The example row was edited and is not imported', ar: 'تم تعديل صف المثال ولن يُستورد' },
  UNKNOWN_COLUMN: { en: 'Column not recognised and ignored', ar: 'عمود غير معروف وتم تجاهله' },
  NOT_FOR_TYPE: { en: 'Not used for this movement type and ignored', ar: 'لا يُستخدم لهذا النوع من الحركات وتم تجاهله' },
  PROJECT_ARCHIVED: { en: 'The project is archived', ar: 'المشروع مؤرشف' },
  DATE_MAY_BE_SWAPPED: {
    en: 'Excel stored this date with day and month that could be swapped: check it',
    ar: 'خزّن Excel هذا التاريخ بيوم وشهر قد يكونان مقلوبين: تحقّق منه',
  },
};

export const ISSUE_SEVERITY_WORDS: Record<'ERROR' | 'WARNING', { en: string; ar: string }> = {
  ERROR: { en: 'Error', ar: 'خطأ' },
  WARNING: { en: 'Warning', ar: 'تحذير' },
};

/** Every code the product knows (used by the parity test). */
export const IMPORT_ISSUE_CODES = Object.values(ImportIssueCode) as ImportIssueCodeValue[];

export function issueWord(code: ImportIssueCodeValue, locale: LocaleValue): string {
  return IMPORT_ISSUE_LABELS[code]?.[locale] ?? code;
}
