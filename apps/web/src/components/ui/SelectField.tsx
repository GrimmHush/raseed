import type { ReactNode, SelectHTMLAttributes } from 'react';
import { CONTROL_BORDER } from './control';

interface SelectFieldProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'children'> {
  id: string;
  label: string;
  hint?: string;
  /** The <option> elements. */
  children: ReactNode;
}

/**
 * A labelled native <select>. `Field` is for text inputs (it wires an `invalid`
 * prop a <select> does not accept), so selects get their own wiring: the label
 * points at the control and the hint is its accessible description.
 */
export function SelectField({ id, label, hint, children, className = '', ...props }: SelectFieldProps) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-ink-muted">
        {label}
      </label>
      <select
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        // text-start, not a physical alignment: in Arabic this must align to the right.
        className={`w-full rounded-control border ${CONTROL_BORDER} bg-white px-3 py-2.5 text-start text-base outline-none transition focus-visible:ring-2 focus-visible:ring-brand-600 ${className}`}
        {...props}
      >
        {children}
      </select>
      {hint && <p id={`${id}-hint`} className="text-xs text-ink-subtle">{hint}</p>}
    </div>
  );
}
