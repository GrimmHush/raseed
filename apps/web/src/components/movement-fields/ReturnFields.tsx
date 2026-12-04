import { useTranslation } from 'react-i18next';
import { ReturnReason } from '@raseed/shared';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';
import { SelectField } from '../ui/SelectField';

interface ReturnFieldsProps {
  reason: string;
  note: string;
  onReason: (value: string) => void;
  onNote: (value: string) => void;
  reasonError?: string;
  noteError?: string;
}

/** The reason block both return types share. That OTHER needs a note is the shared schema's rule; the screen only shows its result. */
export function ReturnFields({ reason, note, onReason, onNote, reasonError, noteError }: ReturnFieldsProps) {
  const { t } = useTranslation('movements');
  return (
    <>
      <SelectField id="movement-return-reason" label={t('entry.returnReason')} className="min-h-11" value={reason} onChange={(event) => onReason(event.target.value)}>
        <option value="">{t('entry.returnReasonPlaceholder')}</option>
        {Object.values(ReturnReason).map((value) => <option key={value} value={value}>{t(`entry.returnReasons.${value}`)}</option>)}
      </SelectField>
      {reasonError && <p role="alert" className="text-xs font-medium text-danger-700">{reasonError}</p>}
      <Field id="movement-return-note" label={t('entry.returnNote')} error={noteError}>
        <Input className="min-h-11" value={note} onChange={(event) => onNote(event.target.value)} />
      </Field>
    </>
  );
}
