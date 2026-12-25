import { useTranslation } from 'react-i18next';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';
import { SelectField } from '../ui/SelectField';

interface AdjustmentFieldsProps {
  /** Empty until chosen: a wrong default would add stock that should have gone. */
  direction: '' | 'IN' | 'OUT';
  reason: string;
  onDirection: (value: 'IN' | 'OUT') => void;
  onReason: (value: string) => void;
  directionError?: string;
  reasonError?: string;
}

/** An adjustment adds or removes stock with no document, so it carries a direction and a reason. The cost field is the form's (IN only). */
export function AdjustmentFields({ direction, reason, onDirection, onReason, directionError, reasonError }: AdjustmentFieldsProps) {
  const { t } = useTranslation('movements');
  return (
    <>
      <SelectField id="movement-direction" label={t('entry.direction')} required error={directionError} className="min-h-11" value={direction} onChange={(event) => onDirection(event.target.value as 'IN' | 'OUT')}>
        {direction === '' && <option value="">{t('entry.directionChoose')}</option>}
        <option value="IN">{t('entry.directions.IN')}</option>
        <option value="OUT">{t('entry.directions.OUT')}</option>
      </SelectField>
      <Field id="movement-adjustment-reason" label={t('entry.adjustmentReason')} required error={reasonError}>
        <Input className="min-h-11" value={reason} onChange={(event) => onReason(event.target.value)} />
      </Field>
    </>
  );
}
