import { useTranslation } from 'react-i18next';
import { BillingInterval, type BillingIntervalValue } from '@raseed/shared';
import { SegmentedControl } from '../../components/ui/SegmentedControl';

/** Monthly or annual prices. */
export function IntervalToggle({ name, value, onChange }: { name: string; value: BillingIntervalValue; onChange: (value: BillingIntervalValue) => void }) {
  const { t } = useTranslation('billing');
  return (
    <SegmentedControl
      name={name}
      variant="toggle"
      label={t('billing:renew.interval')}
      labelHidden
      value={value}
      onChange={(next) => onChange(next as BillingIntervalValue)}
      options={Object.values(BillingInterval).map((option) => ({ value: option, label: t(`billing:interval.${option}`) }))}
    />
  );
}
