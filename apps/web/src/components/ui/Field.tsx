import { cloneElement, type ReactElement } from 'react';

interface ControlProps {
  id?: string;
  invalid?: boolean;
  'aria-describedby'?: string;
}

interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  /** A single control (Input). Field wires id, invalid state and aria-describedby into it. */
  children: ReactElement<ControlProps>;
}

export function Field({ id, label, hint, error, children }: FieldProps) {
  // The hint stays visible next to an error: a short-password error is exactly
  // when the user needs to be told the rule.
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700">
        {label}
      </label>
      {/* Wired here rather than by each caller, so hints and errors are always
          announced and the label always points at the control. */}
      {cloneElement(children, {
        id,
        invalid: Boolean(error),
        'aria-describedby': describedBy || undefined,
      })}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-slate-500">{hint}</p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs font-medium text-red-700">{error}</p>
      )}
    </div>
  );
}
