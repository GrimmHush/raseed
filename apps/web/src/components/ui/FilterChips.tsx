import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';

export interface FilterChip {
  key: string;
  /** The filter's name, as its field is labelled ("Status"). */
  label: string;
  /** What it is set to; user text, so it sits in <bdi>. */
  value: string;
  onRemove: () => void;
}

interface FilterChipsProps {
  /** Names the list for assistive technology ("Active filters"). */
  label: string;
  chips: FilterChip[];
  /** Where focus lands when the last chip is removed (the screen's first filter control). */
  emptyFocusId: string;
  onClearAll?: () => void;
}

/**
 * The filters in force, each a button that removes it (M23). After a removal focus moves to the next chip, else the
 * previous, else `emptyFocusId`, so a keyboard user is never dropped on the page.
 */
export function FilterChips({ label, chips, emptyFocusId, onClearAll }: FilterChipsProps) {
  const { t } = useTranslation('common');
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  // Where focus goes once the removal has reached `chips`: `key` is the chip to focus, `null` the empty-focus target.
  // A removal can land renders later (a router transition commits the address in its own time), so the decision waits
  // until a removed chip is gone from `chips`; a render in between must not spend it (final review m1). Clear all
  // counts as landed once any of its chips is gone (one address write), so a chip it leaves cannot hold it open.
  const pending = useRef<{ removed: string[]; key: string | null } | null>(null);

  useEffect(() => {
    const target = pending.current;
    if (target === null) return;
    if (target.removed.every((key) => chips.some((chip) => chip.key === key))) return;
    pending.current = null;
    if (target.key === null) {
      if (chips.length > 0) return; // the removal left chips: focus stays where the user put it
      document.getElementById(emptyFocusId)?.focus();
      return;
    }
    buttons.current.get(target.key)?.focus();
  });

  if (chips.length === 0) return null;

  function remove(index: number) {
    const neighbour = chips[index + 1] ?? chips[index - 1];
    const removed = chips[index];
    if (!removed) return;
    pending.current = { removed: [removed.key], key: neighbour ? neighbour.key : null };
    removed.onRemove();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <ul aria-label={label} className="flex flex-wrap items-center gap-2">
        {chips.map((chip, index) => (
          <li key={chip.key}>
            <button
              type="button"
              ref={(node) => {
                if (node) buttons.current.set(chip.key, node);
                else buttons.current.delete(chip.key);
              }}
              aria-label={t('filters.remove', { label: chip.label, value: `\u2068${chip.value}\u2069` })}
              onClick={() => remove(index)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-brand-200 bg-brand-50 px-3 text-sm text-brand-700 outline-none transition focus-visible:ring-2 focus-visible:ring-brand-600"
            >
              <span>
                {chip.label}: <bdi>{chip.value}</bdi>
              </span>
              <X aria-hidden="true" className="size-4" />
            </button>
          </li>
        ))}
      </ul>
      {chips.length >= 2 && onClearAll && (
        <button
          type="button"
          onClick={() => {
            pending.current = { removed: chips.map((chip) => chip.key), key: null };
            onClearAll();
          }}
          className="min-h-11 rounded-control px-3 text-sm font-semibold text-brand-700 underline outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
        >
          {t('filters.clearAll')}
        </button>
      )}
    </div>
  );
}
