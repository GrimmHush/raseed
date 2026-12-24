import { useTranslation } from 'react-i18next';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import { CONTROL_BORDER } from './control';
import { FieldError } from './FieldError';

interface SelectFieldProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'children'> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  /** aria-required plus a "(required)" text beside the label (never the native `required`: forms are noValidate). */
  required?: boolean;
  /** The <option> elements. */
  children: ReactNode;
}

/**
 * A labelled native <select>. `Field` is for text inputs (it wires an `invalid`
 * prop a <select> does not accept), so selects get their own wiring: the label
 * points at the control and the hint is its accessible description.
 */
export function SelectField({ id, label, hint, error, required, children, className = '', ...props }: SelectFieldProps) {
  const { t } = useTranslation('common');
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ');
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline gap-1.5">
        <label htmlFor={id} className="block text-sm font-semibold text-ink">
          {label}
        </label>
        {required && (
          <span id={`${id}-required`} aria-hidden="true" className="text-xs text-ink-subtle">{t('form.required')}</span>
        )}
      </div>
      <select
        id={id}
        aria-describedby={describedBy || undefined}
        aria-invalid={error ? true : undefined}
        aria-required={required ? true : undefined}
        // text-start, not a physical alignment: in Arabic this must align to the right.
        className={`w-full rounded-control border bg-white px-3 py-2.5 text-start text-base outline-none transition duration-150 min-h-12 ${error ? 'border-danger-600 ring-1 ring-danger-600' : `${CONTROL_BORDER} hover:border-ink`} focus-visible:ring-2 focus-visible:ring-brand-600 ${className}`}
        {...props}
      >
        {children}
      </select>
      {hint && <p id={`${id}-hint`} className="text-sm text-ink-subtle">{hint}</p>}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}
