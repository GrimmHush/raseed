import type { HTMLAttributes, ReactNode } from 'react';
import { CircleAlert, Info, TriangleAlert } from 'lucide-react';

interface NoticeProps extends HTMLAttributes<HTMLDivElement> {
  tone?: 'info' | 'warning' | 'danger' | 'urgent';
  children: ReactNode;
}

const TONES = {
  info: 'bg-card text-ink',
  warning: 'bg-warning-50 text-warning-700',
  danger: 'bg-danger-50 text-danger-700',
  // Red in its icon alone: it comes often, and a tint that comes often is a ribbon.
  urgent: 'bg-card text-ink',
} as const;
const ICON_TONES = { info: 'text-brand-700', warning: '', danger: '', urgent: 'text-danger-600' } as const;
const ICONS = { info: Info, warning: TriangleAlert, danger: CircleAlert, urgent: CircleAlert } as const;

/**
 * What the shell has to say above a page (D-217): a card on the page, never a strip of colour across the window. The
 * tone is a tint and a shape. The children are the words, then what to press; they wrap on a phone.
 */
export function Notice({ tone = 'info', children, ...rest }: NoticeProps) {
  const Icon = ICONS[tone];
  return (
    <div className="mx-auto w-full max-w-7xl print:hidden px-4 pt-4 sm:px-6 lg:px-8">
      <div {...rest} className={`flex w-full items-start gap-3 rounded-card px-4 py-2 text-sm shadow-card ${TONES[tone]}`}>
        <Icon aria-hidden className={`mt-3 h-5 w-5 shrink-0 ${ICON_TONES[tone]}`} />
        <div className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 [&>*:first-child]:py-2.5">{children}</div>
      </div>
    </div>
  );
}
