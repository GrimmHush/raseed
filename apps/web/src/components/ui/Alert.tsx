import type { ReactNode } from 'react';
import { AlertTriangle, Info } from 'lucide-react';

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

// A shape as well as a colour (WCAG 1.4.1). Decorative: the text says it all.
const ICONS = { error: AlertTriangle, warning: AlertTriangle, info: Info, success: null } as const;

export function Alert({ tone = 'error', children }: AlertProps) {
  const Icon = ICONS[tone];
  return (
    <div role="alert" className={`flex items-start gap-2 rounded-control border px-3 py-2.5 text-sm ${TONES[tone]}`}>
      {Icon && <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
