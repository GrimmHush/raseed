import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Minus, Plus } from 'lucide-react';
import { stepQty } from '../movementBody';
import { Input } from '../ui/Input';
import { westernDigits } from '../westernDigits';

const STEP = 'flex size-14 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700 transition duration-150 hover:bg-brand-100 active:scale-90 disabled:opacity-40';

/** The one number of an entry: large, typed or stepped by one, for a thumb in a glove. Field wires the input. */
export function QtyInput({ value, onValue, ...wired }: { value: string; onValue: (value: string) => void } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>) {
  const { t } = useTranslation('movements');
  const less = stepQty(value, -1);
  const more = stepQty(value, 1);
  return (
    <div className="flex items-center gap-3">
      <button type="button" aria-label={t('entry.less')} aria-controls={wired.id} disabled={less === null || less === '0'} onClick={() => onValue(less ?? value)} className={STEP}>
        <Minus aria-hidden className="h-6 w-6" />
      </button>
      <Input {...wired} ltr inputMode="decimal" autoComplete="off" value={value} onChange={(event) => onValue(westernDigits(event.target.value))} className="min-w-0 !text-center !text-3xl font-semibold tabular-nums" />
      <button type="button" aria-label={t('entry.more')} aria-controls={wired.id} disabled={more === null} onClick={() => onValue(more ?? value)} className={STEP}>
        <Plus aria-hidden className="h-6 w-6" />
      </button>
    </div>
  );
}
