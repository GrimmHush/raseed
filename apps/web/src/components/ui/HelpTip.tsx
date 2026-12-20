import { useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CircleHelp } from 'lucide-react';

/**
 * A question-mark button that opens a short note in flow after it (no portal, no positioning). Escape and moving focus
 * outside close it. Never place one inside a link, a button or a `role="status"` element.
 */
export function HelpTip({ label, children, href, hrefLabel }: { label: string; children: ReactNode; href?: string; hrefLabel?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const pressing = useRef(false);
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the wrapper only hears Escape and blur from the button and link inside it
    <span
      className="inline-block"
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
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-control text-ink-muted hover:text-ink"
      >
        <CircleHelp aria-hidden className="h-5 w-5" />
      </button>
      {open && (
        // The blur a press causes fires right after mousedown; the flag only has to outlive that. Text stays selectable.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a pointer guard, not an action
        <span
          id={id}
          role="note"
          className="block max-w-prose text-sm font-normal text-ink"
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
