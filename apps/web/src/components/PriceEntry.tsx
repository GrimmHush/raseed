import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES, setReceiptPriceSchema } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type CardRow } from '../api/queries';
import { useCompanyCurrency } from '../auth/AuthProvider';
import { serverFields, useErrorText } from '../auth/formErrors';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Input } from './ui/Input';
import { westernDigits } from './westernDigits';

/**
 * The late price entry of HANDOVER section 7.3, on one price-pending receipt. This is the
 * ACCOUNTANT's whole job under section 4, and 63 of the pilot customer's 149 receipts arrive
 * without a price.
 *
 * Saving triggers a replay on the server: the receipt's own value, every later movement's
 * `unitCost` and `totalValue`, the balance and `pricePendingCount` all change. So nothing is
 * patched into the rows the browser already holds -- `onSettled` asks the caller to re-read the
 * card from the server (section 13, and a paginated ledger makes client accumulation wrong on
 * page two regardless).
 *
 * `setReceiptPriceSchema` is the single statement of what a valid price is. Its rules (4 decimal
 * places, no sign, the column's width) are deliberately NOT restated here.
 */
export function PriceEntry({
  row,
  onSettled,
  onCancel,
}: {
  row: Pick<CardRow, 'id'>;
  /** Called once the server has answered and the card must be re-read, with the text to show for it. */
  onSettled: (notice: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(['movements', 'common']);
  const api = useApi();
  const currency = useCompanyCurrency();
  const { forError } = useErrorText();
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const id = `price-${row.id}`;

  // Opened on a row at the bottom of a scrolling table, the buttons would be cut off.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => { formRef.current?.scrollIntoView?.({ block: 'nearest' }); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setInvalid(false);
    setFailure(null);
    // `text` is already normalised: onChange is the only writer, so unlike `buildEntry` -- an
    // exported boundary with callers of its own -- one place suffices here, and a second call would
    // be redundancy no test through this form could ever distinguish from its absence.
    const parsed = setReceiptPriceSchema.safeParse({ unitPrice: text.trim() });
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    setSaving(true);
    try {
      await api.setPrice(row.id, parsed.data);
      // The response body is ignored on purpose: the replay changed more than this one row.
      onSettled(t('movements:card.price.saved'));
    } catch (error) {
      if (serverFields(error).some((field) => field.path === 'unitPrice')) setInvalid(true);
      // Someone else priced it first. Two managers working the same alert is ordinary, not an
      // error: the price is in, so the card is re-read and the reader is told why theirs did nothing.
      else if (error instanceof ApiError && error.code === ERROR_CODES.PRICE_NOT_PENDING) {
        onSettled(forError(error));
        return;
      } else setFailure(forError(error));
      setSaving(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={(event) => void submit(event)} noValidate className="max-w-xs space-y-3">
      {failure && <Alert>{failure}</Alert>}
      <Field id={id} label={t('movements:card.price.label', { currency: t(`common:currency.${currency}`) })} error={invalid ? t('movements:card.price.invalid') : undefined} required>
        {/* Opened by an explicit click, so taking focus is what the user asked for. A phone keypad for
            a price (section 8.4), and an Arabic keyboard's digits normalised as they are typed, so
            what the field shows is already the Western digits section 12 requires. */}
        <Input
          ltr
          // eslint-disable-next-line jsx-a11y/no-autofocus -- opened by an explicit click (above)
          autoFocus
          className="min-h-11"
          inputMode="decimal"
          value={text}
          onChange={(event) => setText(westernDigits(event.target.value))}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={saving} className="min-h-11">{t('movements:card.price.save')}</Button>
        <Button variant="ghost" className="min-h-11" onClick={onCancel}>{t('common:actions.cancel')}</Button>
      </div>
    </form>
  );
}
