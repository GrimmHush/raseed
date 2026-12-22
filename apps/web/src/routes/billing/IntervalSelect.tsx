import { useTranslation } from 'react-i18next';
import { BillingInterval, type BillingIntervalValue } from '@raseed/shared';
import { CONTROL_BORDER } from '../../components/ui/control';
import { Field } from '../../components/ui/Field';

export function IntervalSelect({ value, onChange, label }: { value: BillingIntervalValue; onChange: (v: BillingIntervalValue) => void; label: string }) {
  const { t } = useTranslation('billing');
  return (
    <Field id="renew-interval" label={label}>
      {/* Field wires id and aria into a single control; a select takes the same two props. */}
      <IntervalControl value={value} onChange={onChange} options={Object.values(BillingInterval).map((i) => ({ value: i, label: t(`interval.${i}`) }))} />
    </Field>
  );
}

interface IntervalControlProps {
  id?: string;
  invalid?: boolean;
  'aria-describedby'?: string;
  value: BillingIntervalValue;
  onChange: (v: BillingIntervalValue) => void;
  options: { value: BillingIntervalValue; label: string }[];
}

function IntervalControl({ id, invalid, options, value, onChange, ...aria }: IntervalControlProps) {
  return (
    <select
      id={id}
      aria-invalid={invalid || undefined}
      value={value}
      onChange={(e) => onChange(e.target.value as BillingIntervalValue)}
      className={`w-full rounded-lg border ${CONTROL_BORDER} px-3 py-2.5 text-start text-base sm:w-56`}
      {...aria}
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
