import { useTranslation } from 'react-i18next';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { CONTROL_BORDER, CONTROL_FOCUS } from './control';
import { FieldError } from './FieldError';

interface SelectFieldProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'children'> {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  /** aria-required plus a "(required)" text beside the label (never the native `required`: forms are noValidate). */
  required?: boolean;
  /** Keep the label for assistive technology only, where the chosen option says what it is about. */
  labelHidden?: boolean;
  /** The <option> elements. */
  children: ReactNode;
}

/**
 * A labelled native <select>. `Field` is for text inputs (it wires an `invalid`
 * prop a <select> does not accept), so selects get their own wiring: the label
 * points at the control and the hint is its accessible description.
 */
export function SelectField({ id, label, hint, error, required, labelHidden, children, className = '', ...props }: SelectFieldProps) {
  const { t } = useTranslation('common');
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ');
  return (
    <div className="space-y-1.5">
      <div className={labelHidden ? 'sr-only' : 'flex items-baseline gap-1.5'}>
        <label htmlFor={id} className="block text-sm font-semibold text-ink">
          {label}
        </label>
        {required && (
          <span id={`${id}-required`} aria-hidden="true" className="text-xs text-ink-subtle">{t('form.required')}</span>
        )}
      </div>
      <div className="relative">
        <select
          id={id}
          aria-describedby={describedBy || undefined}
          aria-invalid={error ? true : undefined}
          aria-required={required ? true : undefined}
          // text-start, not a physical alignment: in Arabic this must align to the right.
          className={`w-full appearance-none rounded-control border bg-white py-2.5 pe-10 ps-3.5 text-start text-base transition duration-150 min-h-12 ${error ? 'border-danger-600 ring-1 ring-danger-600' : `${CONTROL_BORDER} hover:border-ink-subtle`} ${CONTROL_FOCUS} ${className}`}
          {...props}
        >
          {children}
        </select>
        {/* Our own arrow: the browser's differs on every system and sits against the edge. */}
        <ChevronDown aria-hidden className="pointer-events-none absolute inset-y-0 end-3 my-auto h-4 w-4 text-ink-muted" />
      </div>
      {hint && <p id={`${id}-hint`} className="text-sm text-ink-subtle">{hint}</p>}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}
