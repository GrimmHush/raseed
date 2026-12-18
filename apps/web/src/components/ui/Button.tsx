import type { ButtonHTMLAttributes } from 'react';
import { useCanWrite } from '../../auth/useSubscription';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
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
  secondary: 'border border-slate-300 bg-white text-ink hover:bg-surface disabled:opacity-50',
  ghost: 'text-brand-700 hover:bg-brand-50 disabled:opacity-50',
  danger: 'bg-danger-600 text-white hover:bg-danger-700 disabled:bg-slate-500',
} as const;

/** md meets the 44px target (WCAG 2.5.5); sm stays compact under a mouse and grows to 44px on a touch screen. */
const SIZES = { sm: 'min-h-8 coarse:min-h-11 px-3 py-1.5 text-sm', md: 'min-h-11 px-4 py-2.5 text-sm' } as const;

/** The button's look as classes, for a link that must read as a button (navigation stays a link, not a button). */
export function buttonClass(variant: keyof typeof VARIANTS = 'secondary', size: keyof typeof SIZES = 'md'): string {
  return `rounded-control font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 ${SIZES[size]} ${VARIANTS[variant]}`;
}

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
      className={`${buttonClass(variant, size)} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
