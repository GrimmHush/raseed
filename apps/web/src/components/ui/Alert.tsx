import type { ReactNode } from 'react';

interface AlertProps {
  tone?: 'error' | 'warning' | 'info';
  children: ReactNode;
}

const TONES = {
  // Errors are red per HANDOVER section 7.8.
  error: 'border-red-300 bg-red-50 text-red-900',
  warning: 'border-amber-300 bg-amber-50 text-amber-900',
  info: 'border-slate-300 bg-white text-slate-700',
} as const;

export function Alert({ tone = 'error', children }: AlertProps) {
  return (
    <div role="alert" className={`rounded-lg border px-3 py-2.5 text-sm ${TONES[tone]}`}>
      {children}
    </div>
  );
}
