import { useId, useRef, type KeyboardEvent } from 'react';

export interface SegmentedOption {
  value: string;
  label: string;
}

interface SegmentedControlProps {
  /** Prefixes the options' ids. */
  name: string;
  value: string;
  onChange: (value: string) => void;
  options: SegmentedOption[];
  /** The group's label. */
  label: string;
  /** Keep the label for assistive technology only, when the page already says what the choice is about. */
  labelHidden?: boolean;
  /** `choice` is a row of bordered buttons; `toggle` is one pill holding the options, for a two-way switch. */
  variant?: 'choice' | 'toggle';
}

/**
 * One choice among a few, all on screen at once: an ARIA radiogroup of buttons with a roving tabindex (only the
 * checked option is in the tab order). Left and Right follow the visual order, so under dir=rtl Right moves to the
 * previous option; Up and Down move by document order in both directions; Home and End jump to the ends. As with
 * native radios, moving the focus also chooses. The options wrap onto more rows on a narrow screen.
 */
export function SegmentedControl({ name, value, onChange, options, label, labelHidden = false, variant = 'choice' }: SegmentedControlProps) {
  const toggle = variant === 'toggle';
  const labelId = useId();
  const group = useRef<HTMLDivElement>(null);
  const checkedIndex = options.findIndex((o) => o.value === value);
  // With nothing checked, the first option takes the tab stop, or the group could not be reached by keyboard.
  const tabStop = checkedIndex >= 0 ? checkedIndex : 0;
  const optionId = (index: number) => `${name}-${index}`;

  function move(to: number) {
    const index = (to + options.length) % options.length;
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    document.getElementById(optionId(index))?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    // Read from the DOM at the keypress: the page's direction, or a nearer dir attribute, is what the user sees.
    const rtl = (group.current?.closest('[dir]')?.getAttribute('dir') ?? document.documentElement.dir) === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
    switch (event.key) {
      case forward:
      case 'ArrowDown':
        event.preventDefault();
        move(index + 1);
        return;
      case backward:
      case 'ArrowUp':
        event.preventDefault();
        move(index - 1);
        return;
      case 'Home':
        event.preventDefault();
        move(0);
        return;
      case 'End':
        event.preventDefault();
        move(options.length - 1);
        return;
      default:
    }
  }

  return (
    <div className={toggle ? 'mt-5' : 'space-y-1.5'}>
      <p id={labelId} className={labelHidden ? 'sr-only' : 'block text-sm font-semibold text-ink-muted'}>{label}</p>
      <div
        ref={group}
        role="radiogroup"
        aria-labelledby={labelId}
        className={toggle ? 'mx-auto flex w-fit rounded-control border border-slate-200 bg-white p-1' : 'flex flex-wrap gap-2'}
      >
        {options.map((option, index) => {
          const checked = index === checkedIndex;
          return (
            <button
              key={option.value}
              id={optionId(index)}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={index === tabStop ? 0 : -1}
              onClick={() => onChange(option.value)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={toggle
                ? `min-h-11 rounded-control px-4 py-1.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
                  checked ? 'bg-brand-700 text-white' : 'text-ink-muted hover:bg-slate-100'}`
                : `min-h-11 rounded-control border px-3 py-2 text-sm font-semibold transition ${
                  checked ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-300 bg-white text-ink hover:bg-surface'}`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
