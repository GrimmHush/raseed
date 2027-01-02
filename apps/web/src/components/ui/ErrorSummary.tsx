import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

interface ErrorSummaryProps {
  id: string;
  /** An entry without a `fieldId` is a problem of the form as a whole: plain text, not a link. */
  errors: { fieldId?: string; message: string }[];
  /** Bump on each failed submit: the summary takes focus then, so a screen reader announces it. */
  focusKey: number;
}

/**
 * The list of a form's problems after a failed submit. Each link focuses its field without touching the URL
 * (preventDefault: no history entry, so the router and any leave guard never see it).
 */
export function ErrorSummary({ id, errors, focusKey }: ErrorSummaryProps) {
  const { t } = useTranslation('common');
  const ref = useRef<HTMLDivElement>(null);
  const hasErrors = errors.length > 0;
  useEffect(() => {
    // Only a submit (a changed key above 0) moves focus, never errors appearing later from a blur. The ref is null
    // when there are no errors (nothing rendered).
    if (focusKey > 0) ref.current?.focus();
  }, [focusKey]);
  if (!hasErrors) return null;
  return (
    <div
      ref={ref}
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      className="animate-settle rounded-control bg-danger-50 p-4"
    >
      <h2 id={`${id}-title`} className="text-md font-semibold text-danger-700">
        {t('form.errorSummary', { count: errors.length })}
      </h2>
      <ul className="mt-2 list-disc space-y-1 break-words ps-5 text-sm">
        {errors.map(({ fieldId, message }, index) => (
          // Two problems can name one field (or none), so the index is part of the key.
          <li key={`${index}-${fieldId ?? 'text'}`}>
            {fieldId === undefined ? (
              <span className="text-danger-700">{message}</span>
            ) : (
              <a
                href={`#${fieldId}`}
                className="text-danger-700 underline"
                onClick={(ev) => {
                  ev.preventDefault();
                  document.getElementById(fieldId)?.focus();
                }}
              >
                {message}
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
