import { useTranslation } from 'react-i18next';
import { BillingInterval, type BillingIntervalValue } from '@raseed/shared';
import { SelectField } from '../../components/ui/SelectField';

export function IntervalSelect({ value, onChange, label }: { value: BillingIntervalValue; onChange: (v: BillingIntervalValue) => void; label: string }) {
  const { t } = useTranslation('billing');
  return (
    <div className="sm:w-56">
      <SelectField id="renew-interval" label={label} value={value} onChange={(e) => onChange(e.target.value as BillingIntervalValue)}>
        {Object.values(BillingInterval).map((i) => <option key={i} value={i}>{t(`interval.${i}`)}</option>)}
      </SelectField>
    </div>
  );
}
