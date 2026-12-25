import { useTranslation } from 'react-i18next';
import { FieldError } from './FieldError';
import { cloneElement, type ReactElement, type ReactNode } from 'react';

interface ControlProps {
  id?: string;
  invalid?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean | 'true' | 'false';
}

interface FieldProps {
  id: string;
  /** Usually text; a node when part of it must be isolated (a unit inside the label, see isolateName). */
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  /** Marks the control invalid for a problem shown outside this Field (a message shared by several controls). */
  invalid?: boolean;
  /** Ids of elements outside this Field that also describe the control, appended after its own hint and error. */
  describedBy?: string;
  /**
   * Marks the field required: aria-required on the control (never the native `required`, forms are noValidate) and a
   * "(required)" text beside the label, outside it, so the accessible name does not change.
   */
  required?: boolean;
  /** No "(required)" text: for a short form whose fields are all required, where only an optional one is marked. */
  unmarked?: boolean;
  /** A link about this field, at the end of its label's line. After the control in the tab order, so typing comes first. */
  aside?: ReactNode;
  /** A single control (Input). Field wires id, invalid state and aria-describedby into it. */
  children: ReactElement<ControlProps>;
}

export function Field({ id, label, hint, error, invalid, describedBy: extra, required, unmarked, aside, children }: FieldProps) {
  const { t } = useTranslation('common');
  // The hint stays visible next to an error: a short-password error is exactly
  // when the user needs to be told the rule.
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null, extra]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="relative space-y-1.5">
      {required && !unmarked ? (
        <div className="flex items-baseline gap-1.5">
          <label htmlFor={id} className="block text-sm font-semibold text-ink">
            {label}
          </label>
          <span id={`${id}-required`} aria-hidden="true" className="text-xs text-ink-subtle">{t('form.required')}</span>
        </div>
      ) : (
        <label htmlFor={id} className="block text-sm font-semibold text-ink">
          {label}
        </label>
      )}
      {/* Wired here rather than by each caller, so hints and errors are always
          announced and the label always points at the control. */}
      {cloneElement(children, {
        id,
        invalid: Boolean(error) || Boolean(invalid),
        'aria-describedby': describedBy || undefined,
        'aria-required': required ? 'true' : undefined,
      })}
      {aside && <div className="absolute -top-5 end-0 !mt-0">{aside}</div>}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-ink-subtle">{hint}</p>
      )}
      {error && (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      )}
    </div>
  );
}
