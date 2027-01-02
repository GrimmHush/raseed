import { useEffect, type FocusEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatQtyUnit, type LocaleValue } from '@raseed/shared';
import type { ItemSummary } from '../../api/queries';
import { useAvailable } from '../entryReads';
import { isolateName } from '../isolateName';
import { ItemPicker } from '../ItemPicker';
import { exceedsAvailable } from '../movementBody';
import type { LineErrors } from '../severalBody';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';
import { FieldError } from '../ui/FieldError';
import { Input } from '../ui/Input';
import { westernDigits } from '../westernDigits';

/** One line as it is typed. `key` stays the line's own while others are added and removed. */
export interface SeveralLineValue { key: number; item: ItemSummary | null; qty: string; price: string; expiryDate: string }

/** A line's controls carry its key, so the error summary links to the right ones. */
export const lineIds = (key: number) => ({
  item: `several-item-${key}`, qty: `several-qty-${key}`, price: `several-price-${key}`, expiry: `several-expiry-${key}`, message: `several-message-${key}`,
});

interface SeveralLineProps {
  n: number;
  line: SeveralLineValue;
  projectId: string;
  /** Stock leaves (an issue), so the quantity is held against what is available. */
  leavesStock: boolean;
  /** The unit price's label while one may be entered, else null. */
  priceLabel: string | null;
  priceHint: ReactNode;
  errors: LineErrors | undefined;
  /** What is wrong with the line as a whole: the item is on the list already, or the server refused it. */
  message: string | undefined;
  /** The available figure this phone refused the line against (D-046), if it did. */
  blocked: string | undefined;
  /** Bumped to read the balance again after a refusal. */
  refresh: number;
  canRemove: boolean;
  onChange: (change: Partial<Omit<SeveralLineValue, 'key'>>) => void;
  onQtyBlur: (event: FocusEvent<HTMLInputElement>) => void;
  onRemove: () => void;
}

/** One item of a receipt or issue of several (D-240): the item, its quantity, and on a receipt its price and expiry date. */
export function SeveralLine({ n, line, projectId, leavesStock, priceLabel, priceHint, errors, message, blocked, refresh, canRemove, onChange, onQtyBlur, onRemove }: SeveralLineProps) {
  const { t, i18n } = useTranslation(['movements', 'errors']);
  const locale = i18n.language as LocaleValue;
  const { item, qty } = line;
  const ids = lineIds(line.key);
  const { available, reload } = useAvailable(item?.id, projectId);
  useEffect(() => { if (refresh > 0) void reload(); }, [refresh, reload]);
  const shown = blocked ?? available;
  const overIssue = leavesStock && item !== null && shown !== null && (blocked !== undefined || exceedsAvailable(qty, shown));
  const error = (key: 'item' | 'qty' | 'price' | 'expiry') => (errors?.[key] ? t(`movements:entry.errors.${key}`) : undefined);

  return (
    <div role="group" aria-label={t('movements:entry.several.line', { n })} className="space-y-3 rounded-control border border-slate-200 p-3">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <p aria-hidden className="text-sm font-semibold text-ink">{t('movements:entry.several.line', { n })}</p>
        {canRemove && (
          <Button variant="ghost" className="min-h-11 min-w-11" aria-label={t('movements:entry.several.remove', { n })} onClick={onRemove}>&times;</Button>
        )}
      </div>
      <div>
        <div className="space-y-3">
          <ItemPicker
            inputId={ids.item}
            nextId={ids.qty}
            required
            projectId={projectId || undefined}
            selected={item}
            onSelect={(picked) => onChange({ item: picked, expiryDate: '' })}
            onClear={() => onChange({ item: null, expiryDate: '' })}
            error={error('item')}
          />
          {item && message && <div id={ids.message}><FieldError>{message}</FieldError></div>}
          {item && !item.active && !leavesStock && <Alert tone="warning">{t('errors:ITEM_INACTIVE')}</Alert>}
        </div>
        {/* Said when it arrives: the focus is in the quantity by then, past it. */}
        <div aria-live="polite">
          {item && available !== null && (
            <p className="mt-3 text-sm font-semibold text-ink">{t('movements:entry.available', { qty: formatQtyUnit(available, item.unit, locale) })}</p>
          )}
        </div>
      </div>
      <Field
        id={ids.qty}
        label={item ? isolateName(t, 'movements:entry.qtyWithUnit', item.unit) : t('movements:entry.qty')}
        required
        error={error('qty')}
        invalid={overIssue || (item !== null && message !== undefined)}
        describedBy={[item && message ? ids.message : null, overIssue ? `${ids.qty}-over` : null].filter(Boolean).join(' ') || undefined}
      >
        <Input ltr className="min-h-11" inputMode="decimal" autoComplete="off" value={qty} onBlur={onQtyBlur} onChange={(event) => onChange({ qty: westernDigits(event.target.value) })} />
      </Field>
      {overIssue && (
        <p id={`${ids.qty}-over`} role="status" className="animate-settle rounded-control bg-warning-50 px-4 py-3 text-md text-warning-700">
          {t('movements:entry.overIssue', { qty: formatQtyUnit(shown, item.unit, locale) })}
        </p>
      )}
      {priceLabel !== null && (
        <Field id={ids.price} label={priceLabel} hint={priceHint} error={error('price')}>
          <Input ltr className="min-h-11" inputMode="decimal" value={line.price} onChange={(event) => onChange({ price: westernDigits(event.target.value) })} />
        </Field>
      )}
      {!leavesStock && item?.tracksExpiry && (
        <Field id={ids.expiry} label={t('movements:entry.expiry')} hint={t('movements:entry.expiryHint')} error={error('expiry')}>
          <Input ltr type="date" className="min-h-11" value={line.expiryDate} onChange={(event) => onChange({ expiryDate: event.target.value })} />
        </Field>
      )}
    </div>
  );
}
