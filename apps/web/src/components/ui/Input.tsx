import { forwardRef, type InputHTMLAttributes } from 'react';
import { CONTROL_BORDER } from './control';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  /** For values that always read LTR: emails, phone numbers. Numeric inputs are LTR without it. */
  ltr?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid, ltr, className = '', ...props },
  ref,
) {
  const fixedLtr = ltr || props.type === 'number' || props.inputMode === 'decimal' || props.inputMode === 'numeric';
  return (
    <input
      ref={ref}
      aria-invalid={invalid || undefined}
      // An email address or a number is LTR even inside an Arabic page; without it the cursor and a
      // leading "@" or minus sign land on the wrong side. Free text (a name in either script) follows
      // what is typed: dir=auto takes the first strong character, and an empty field the page's direction.
      dir={fixedLtr ? 'ltr' : 'auto'} // logical-css-ignore: emails, phone numbers and numbers are direction-fixed content
      // text-start, not a physical alignment: in Arabic this must align to the right.
      className={`w-full min-h-12 rounded-control border bg-white px-3.5 py-2.5 text-start text-base outline-none transition duration-150
          focus-visible:ring-2 focus-visible:ring-brand-600 ${invalid ? 'border-danger-600 ring-1 ring-danger-600' : `${CONTROL_BORDER} hover:border-ink`} ${className}`}
      {...props}
    />
  );
});
