import type { ButtonHTMLAttributes } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost';
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  loading,
  disabled,
  type = 'button',
  children,
  className = '',
  ...props
}: ButtonProps) {
  const styles =
    variant === 'primary'
      ? 'bg-brand-700 text-white hover:bg-brand-600 disabled:bg-slate-300'
      : 'text-brand-700 hover:bg-brand-50';
  return (
    <button
      type={type}
      // aria-busy rather than swapping the label, so the accessible name is stable.
      aria-busy={loading || undefined}
      disabled={loading || disabled}
      className={`rounded-lg px-4 py-2.5 text-sm font-semibold transition ${styles} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
