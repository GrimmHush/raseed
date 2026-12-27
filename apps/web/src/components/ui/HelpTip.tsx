import { useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CircleHelp } from 'lucide-react';

/**
 * A question-mark button that opens a short note in flow after it (no portal, no positioning). Escape and moving focus
 * outside close it. Never place one inside a link, a button or a `role="status"` element.
 *
 * `tight`: for a small text label's row (a figure's caption), which must be a wrapping flexbox: the wrapper is
 * `contents`, so the button stays beside the label, open or closed, and the note takes the line below. The 44 px button
 * overhangs its line by 14 px above and below (negative margins) so the row is as tall as the text and its neighbours'
 * labels and values line up; `relative` keeps the whole target above the value under it, and the note starts below it.
 */
export function HelpTip({ label, children, href, hrefLabel, tight = false }: { label: string; children: ReactNode; href?: string; hrefLabel?: string; tight?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const pressing = useRef(false);
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the wrapper only hears Escape and blur from the button and link inside it
    <span
      className={tight ? 'contents' : 'inline-block'}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
      onBlur={(event) => {
        // Safari and iOS do not focus a pressed link, so its press blurs the button with a null relatedTarget.
        if (pressing.current) return;
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        data-testid="help-tip"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-ink-muted hover:text-ink${tight ? ' relative -my-3.5' : ''}`}
      >
        <CircleHelp aria-hidden className="h-5 w-5" />
      </button>
      {open && (
        // The blur a press causes fires right after mousedown; the flag only has to outlive that. Text stays selectable.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a pointer guard, not an action
        <span
          id={id}
          role="note"
          className={`block max-w-prose text-sm font-normal text-ink${tight ? ' basis-full pt-3.5' : ''}`}
          onMouseDown={() => {
            pressing.current = true;
            setTimeout(() => { pressing.current = false; }, 0);
          }}
        >
          {children}
          {href && (
            <>
              {' '}
              <Link to={href} className="font-semibold underline underline-offset-2">{hrefLabel}</Link>
            </>
          )}
        </span>
      )}
    </span>
  );
}
