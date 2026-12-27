import type { ButtonHTMLAttributes } from 'react';
import { useCanWrite } from '../../auth/useSubscription';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  /** D-054: this button changes data, so a read-only subscription disables it (the screen says why with ReadOnlyReason). */
  writes?: boolean;
}

/**
 * The filled variants keep white text when disabled, on slate-500 (4.76:1), not a pale grey: `transition` animates the
 * background between the disabled and the enabled colour, and every colour on that way must hold 4.5:1 with white, or
 * a button scanned (or read) while it turns enabled fails contrast (M17c final fix 0: signup's submit, enabled once the
 * Terms read settles). contrast.test.ts checks both ends and the way between.
 */
const VARIANTS = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-slate-500',
  secondary: 'bg-slate-200 text-ink hover:bg-slate-300 disabled:opacity-50',
  ghost: 'text-brand-700 hover:bg-brand-50 disabled:opacity-50',
  danger: 'bg-danger-600 text-white hover:bg-danger-700 disabled:bg-slate-500',
} as const;

/** A working button keeps its own colour: grey would say "not available", and it is busy doing what was asked. */
const WORKING = {
  primary: 'disabled:!bg-brand-700',
  secondary: 'disabled:!opacity-100',
  ghost: 'disabled:!opacity-100',
  danger: 'disabled:!bg-danger-600',
} as const;

/** md meets the 44px target (WCAG 2.5.5); sm stays compact under a mouse and grows to 44px on a touch screen; lg is the one action of a signed-out page. */
const SIZES = { sm: 'min-h-8 coarse:min-h-11 px-3.5 py-1.5 text-sm', md: 'min-h-11 px-5 py-2.5 text-md', lg: 'min-h-12 px-6 py-3 text-base' } as const;

/** The button's look as classes, for a link that must read as a button (navigation stays a link, not a button). */
export function buttonClass(variant: keyof typeof VARIANTS = 'secondary', size: keyof typeof SIZES = 'md'): string {
  return `rounded-full font-semibold transition duration-150 enabled:active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 ${SIZES[size]} ${VARIANTS[variant]}`;
}

/** `buttonClass` for a link: laid out as a flex box, so a block or inline link centres its text in the 44px target. */
export function buttonLinkClass(variant: keyof typeof VARIANTS = 'secondary', size: keyof typeof SIZES = 'md'): string {
  return `inline-flex w-fit items-center justify-center whitespace-nowrap active:scale-[0.97] ${buttonClass(variant, size)}`;
}

/** The link above a screen's title that goes back to its list: close to the title it belongs to, not a section of its own. */
export const BACK_LINK = '-mb-5 flex min-h-11 w-fit items-center text-sm font-semibold text-brand-700 hover:underline';

export function Button({
  variant = 'primary',
  size = 'md',
  loading,
  writes,
  disabled,
  type = 'button',
  children,
  className = '',
  ...props
}: ButtonProps) {
  const canWrite = useCanWrite();
  return (
    <button
      type={type}
      // aria-busy rather than swapping the label, so the accessible name is stable.
      aria-busy={loading || undefined}
      disabled={loading || disabled || (writes && !canWrite)}
      // Working: the label gives way to a spinner in the same space, so nothing moves; it stays in the accessible name.
      className={`${buttonClass(variant, size)} ${loading ? `relative !text-transparent ${WORKING[variant]}` : ''} ${className}`}
      {...props}
    >
      {children}
      {loading && (
        <span aria-hidden="true" className={`absolute inset-0 flex items-center justify-center ${variant === 'primary' || variant === 'danger' ? 'text-white' : 'text-brand-700'}`}>
          <span className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
        </span>
      )}
    </button>
  );
}
