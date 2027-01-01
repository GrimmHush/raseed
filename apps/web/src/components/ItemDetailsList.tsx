import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatInt, formatQty, type LocaleValue } from '@raseed/shared';
import type { ItemDetail } from '../api/queries';

/**
 * A stored address as a link may use it, or null. The API takes http and https only, but what is shown is checked again
 * here: a `javascript:` address in a link would run as the reader.
 */
export function webAddress(stored: string | null): string | null {
  if (!stored) return null;
  try {
    const url = new URL(stored);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * An item's optional details on its card (D-237), only those it has. The picture is a link and never an image: it is on
 * someone else's server, which the content policy does not allow in a page and which would learn who looks.
 */
export function ItemDetailsList({ item, locale }: { item: ItemDetail; locale: LocaleValue }) {
  const { t } = useTranslation('catalog');
  const picture = webAddress(item.imageUrl);
  const details: [string, ReactNode][] = [];
  if (item.dimensions) details.push([t('details.dimensions'), <bdi key="dimensions">{item.dimensions}</bdi>]);
  if (item.pcsPerBox !== null) details.push([t('details.pcsPerBox'), formatInt(item.pcsPerBox, locale)]);
  if (item.m2PerBox !== null) details.push([t('details.m2PerBox'), formatQty(item.m2PerBox, locale)]);
  if (item.notes) details.push([t('details.notes'), <bdi key="notes" className="whitespace-pre-line break-words">{item.notes}</bdi>]);
  if (details.length === 0 && !picture) return null;
  return (
    <div className="space-y-1">
      {details.length > 0 && (
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {details.map(([label, value]) => (
            <div key={label} className="flex gap-2">
              <dt className="font-semibold text-ink">{label}:</dt>
              <dd className="min-w-0 text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {picture && (
        <a href={picture} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline">
          {t('details.picture')}
        </a>
      )}
    </div>
  );
}
