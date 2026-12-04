import type { ReactNode } from 'react';

interface AlertProps {
  tone?: 'error' | 'warning' | 'info' | 'success';
  children: ReactNode;
}

const TONES = {
  // Errors are red per HANDOVER section 7.8.
  error: 'border-danger-600/40 bg-danger-50 text-danger-700',
  warning: 'border-warning-600/40 bg-warning-50 text-warning-700',
  info: 'border-info-600/40 bg-info-50 text-info-700',
  success: 'border-success-600/40 bg-success-50 text-success-700',
} as const;

export function Alert({ tone = 'error', children }: AlertProps) {
  return (
    <div role="alert" className={`rounded-control border px-3 py-2.5 text-sm ${TONES[tone]}`}>
      {children}
    </div>
  );
}
