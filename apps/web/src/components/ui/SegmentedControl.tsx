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
  /** `choice` is a track of options that may wrap; `toggle` is one pill holding the options, for a two-way switch. */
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
      <p id={labelId} className={labelHidden ? 'sr-only' : 'block text-sm font-semibold text-ink'}>{label}</p>
      <div
        ref={group}
        role="radiogroup"
        aria-labelledby={labelId}
        className={toggle ? 'mx-auto flex w-fit rounded-full bg-slate-200 p-1' : 'flex flex-wrap gap-1 rounded-2xl bg-slate-200 p-1'}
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
                ? `min-h-11 rounded-full px-5 py-1.5 text-sm font-semibold transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${
                  checked ? 'bg-brand-700 text-white' : 'text-ink-muted hover:text-ink'}`
                : `min-h-11 flex-auto rounded-control px-4 py-2 text-md font-semibold transition duration-150 active:scale-[0.97] ${
                  checked ? 'bg-brand-700 text-white shadow-card' : 'text-ink hover:bg-white/60'}`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
