import type { LocaleValue } from '@raseed/shared';

/**
 * The name to show: the viewer's language first, the other as a fallback (HANDOVER section 12).
 * An item or category may have only one of the two, and must still be legible in either UI.
 * '' when it has neither, which only a row from before the database CHECK could be.
 */
export function displayName(thing: { nameEn: string | null; nameAr: string | null }, locale: LocaleValue): string {
  const [first, second] = locale === 'ar' ? [thing.nameAr, thing.nameEn] : [thing.nameEn, thing.nameAr];
  return first || second || '';
}

/**
 * An item's code and name inside a sentence that is plain text (an error summary's entry, a copied line): each between
 * the isolate characters that do there what `<bdi>` does in markup.
 */
export function isolatedItemName(item: { code: string; nameEn: string | null; nameAr: string | null }, locale: LocaleValue): string {
  return `\u2068${item.code}\u2069 \u2068${displayName(item, locale)}\u2069`;
}
