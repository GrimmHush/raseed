import type { ReactNode } from 'react';
import { AlertTriangle, CircleCheck, Info } from 'lucide-react';

interface AlertProps {
  tone?: 'error' | 'warning' | 'info' | 'success';
  children: ReactNode;
}

const TONES = {
  // Errors are red per HANDOVER section 7.8.
  error: 'bg-danger-50 text-danger-700',
  warning: 'bg-warning-50 text-warning-700',
  info: 'bg-info-50 text-info-700',
  success: 'bg-success-50 text-success-700',
} as const;

// A shape as well as a colour (WCAG 1.4.1). Decorative: the text says it all.
const ICONS = { error: AlertTriangle, warning: AlertTriangle, info: Info, success: CircleCheck } as const;

export function Alert({ tone = 'error', children }: AlertProps) {
  const Icon = ICONS[tone];
  return (
    <div role="alert" className={`flex items-start animate-settle gap-2.5 rounded-control px-4 py-3 text-md ${TONES[tone]}`}>
      <Icon aria-hidden className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
