import { useId, type KeyboardEvent } from 'react';
import { useSlidingThumb } from './useSlidingThumb';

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
 * native radios, moving the focus also chooses. A white thumb slides to the choice; its teal edge is what marks it (3:1),
 * and the words keep their contrast on it and off it, so nothing is unreadable on the way. The options wrap onto more rows on a narrow screen;
 * four of them make two rows of two there, not three and one.
 */
export function SegmentedControl({ name, value, onChange, options, label, labelHidden = false, variant = 'choice' }: SegmentedControlProps) {
  const toggle = variant === 'toggle';
  const labelId = useId();
  const { group, style: thumb } = useSlidingThumb<HTMLDivElement>(value);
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
    <div className={toggle ? undefined : `space-y-1.5 ${options.length === 4 ? 'w-full sm:w-auto' : ''}`}>
      <p id={labelId} className={labelHidden ? 'sr-only' : 'block text-sm font-semibold text-ink'}>{label}</p>
      <div
        ref={group}
        role="radiogroup"
        aria-labelledby={labelId}
        className={`relative isolate ${toggle ? 'flex w-fit rounded-full bg-slate-200 p-0.5' : `gap-1 rounded-2xl bg-slate-200 p-1 ${options.length === 4 ? 'grid w-full grid-cols-2 sm:flex sm:w-auto sm:flex-wrap' : 'flex flex-wrap'}`}`}
      >
        {thumb && (
          <span
            aria-hidden="true"
            style={thumb}
            className={`slide-thumb absolute z-0 bg-card shadow-card ring-1 ring-brand-700 ${toggle ? 'rounded-full' : 'rounded-control'}`}
          />
        )}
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
              className={`${thumb ? 'slide-option ' : ''}relative z-10 min-h-11 font-semibold transition duration-150 active:scale-[0.97] ${
                toggle ? 'rounded-full px-5 py-1.5 text-sm' : 'flex-auto rounded-control px-2 py-2 text-md sm:px-4'} ${
                checked ? `text-brand-800 ${thumb ? '' : 'bg-card ring-1 ring-brand-700'}` : 'text-ink hover:bg-card/60'}`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
