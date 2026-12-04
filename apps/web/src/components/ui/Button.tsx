import type { ButtonHTMLAttributes } from 'react';
import { useCanWrite } from '../../auth/useSubscription';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost';
  loading?: boolean;
  /** D-054: this button changes data, so a read-only subscription disables it (the screen says why with ReadOnlyReason). */
  writes?: boolean;
}

export function Button({
  variant = 'primary',
  loading,
  writes,
  disabled,
  type = 'button',
  children,
  className = '',
  ...props
}: ButtonProps) {
  const canWrite = useCanWrite();
  const styles =
    variant === 'primary'
      ? 'bg-brand-700 text-white hover:bg-brand-600 disabled:bg-slate-300'
      : 'text-brand-700 hover:bg-brand-50 disabled:opacity-50';
  return (
    <button
      type={type}
      // aria-busy rather than swapping the label, so the accessible name is stable.
      aria-busy={loading || undefined}
      disabled={loading || disabled || (writes && !canWrite)}
      className={`rounded-lg px-4 py-2.5 text-sm font-semibold transition ${styles} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
