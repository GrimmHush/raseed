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
