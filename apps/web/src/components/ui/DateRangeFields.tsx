import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDays, dayInZone } from '@raseed/shared';
import { useCompanyTimeZone } from '../../auth/AuthProvider';
import { Field } from './Field';
import { Input } from './Input';
import { SelectField } from './SelectField';

export type RangePreset = 'last7' | 'last30' | 'last90' | 'thisMonth' | 'custom' | 'all';
type RangedPreset = Exclude<RangePreset, 'custom' | 'all'>;

const RANGED: readonly RangedPreset[] = ['last7', 'last30', 'last90', 'thisMonth'];

/** The days a preset spans, ending on `today` (a company-zone day, D-024). */
export function presetRange(preset: RangedPreset, today: string): { from: string; to: string } {
  switch (preset) {
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'last90':
      return { from: addDays(today, -89), to: today };
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today };
  }
}

/** Which preset the dates are: an exact match, else `all` (both empty, where allowed), else `custom`. */
export function presetOf(from: string, to: string, today: string, allowAll: boolean): RangePreset {
  if (allowAll && !from && !to) return 'all';
  for (const preset of RANGED) {
    const range = presetRange(preset, today);
    if (range.from === from && range.to === to) return preset;
  }
  return 'custom';
}

/** The text of a period filter chip: "2026-12-01 to 2026-12-18", "From ..." or "Until ..."; `null` with neither end. */
export function periodChipText(t: TFunction<'common'>, from: string, to: string): string | null {
  if (from && to) return t('range.chip', { from, to });
  if (from) return t('range.from', { from });
  if (to) return t('range.to', { to });
  return null;
}

interface DateRangeFieldsProps {
  /** Ids become `${idPrefix}-preset`, `${idPrefix}-from` and `${idPrefix}-to`. */
  idPrefix: string;
  from: string;
  to: string;
  /** One call with both days, so a preset is one address write. "All dates" sends two empty strings. */
  onChange: (range: { from: string; to: string }) => void;
  fromLabel: string;
  toLabel: string;
  /** Offers "All dates" (an empty range) where the screen allows one. */
  allowAll?: boolean;
  /**
   * The company day the presets end on. A screen whose default window is a preset passes the day it froze at mount,
   * so its default still reads as that preset after the company's midnight; without it, the day this mounted.
   */
  today?: string;
  /**
   * For a filter in a card's head: the period alone, its label for assistive technology only. The two dates come when
   * the reader chooses their own, and stay while the period is not one of the presets.
   */
  compact?: boolean;
}

/** A period preset and the two date inputs. The preset is derived from the dates; it keeps no state of its own. */
export function DateRangeFields({ idPrefix, from, to, onChange, fromLabel, toLabel, allowAll = false, today: todayProp, compact = false }: DateRangeFieldsProps) {
  const { t } = useTranslation('common');
  const timeZone = useCompanyTimeZone();
  // Frozen at mount, not read each render: across the company's midnight a re-render would otherwise move every
  // preset by a day, and the screen's default window would show as "Custom" (final review m2).
  const [mountDay] = useState(() => dayInZone(new Date(), timeZone));
  const today = todayProp ?? mountDay;
  const actual = presetOf(from, to, today, allowAll);
  const [choosing, setChoosing] = useState(false);
  const preset = compact && choosing ? 'custom' : actual;
  return (
    <>
      <SelectField
        id={`${idPrefix}-preset`}
        label={t('range.label')}
        labelHidden={compact}
        className="min-h-11"
        value={preset}
        onChange={(event) => {
          const chosen = event.target.value as RangePreset;
          setChoosing(chosen === 'custom');
          if (chosen === 'all') onChange({ from: '', to: '' });
          else if (chosen !== 'custom') onChange(presetRange(chosen, today));
        }}
      >
        {RANGED.map((p) => <option key={p} value={p}>{t(`range.${p}`)}</option>)}
        {allowAll && <option value="all">{t('range.all')}</option>}
        {(compact || preset === 'custom') && <option value="custom">{t('range.custom')}</option>}
      </SelectField>
      {(!compact || preset === 'custom') && (
        // Side by side on a phone; from `sm` up each takes its own column of the filter grid.
        <div className="grid grid-cols-2 gap-3 sm:contents">
          <Field id={`${idPrefix}-from`} label={fromLabel}>
            <Input ltr type="date" className="min-h-11 min-w-0" value={from} max={to || undefined} onChange={(event) => onChange({ from: event.target.value, to })} />
          </Field>
          <Field id={`${idPrefix}-to`} label={toLabel}>
            <Input ltr type="date" className="min-h-11 min-w-0" value={to} min={from || undefined} onChange={(event) => onChange({ from, to: event.target.value })} />
          </Field>
        </div>
      )}
    </>
  );
}
