import { forwardRef, type InputHTMLAttributes } from 'react';
import { CONTROL_BORDER } from './control';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  /** For values that always read LTR: emails, phone numbers. */
  ltr?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid, ltr, className = '', ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      // An email address is LTR even inside an Arabic page; without it
      // the cursor and a leading "@" land on the wrong side.
      dir={ltr ? 'ltr' : undefined} // logical-css-ignore: emails and phone numbers are direction-fixed content
      // text-start, not a physical alignment: in Arabic this must align to the right.
      className={`w-full rounded-control border bg-white px-3 py-2.5 text-start text-base outline-none transition
          focus-visible:ring-2 focus-visible:ring-brand-600 ${invalid ? 'border-danger-600' : CONTROL_BORDER} ${className}`}
      {...props}
    />
  );
});
