import type { ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';

/** One field's problem, under the field: a mark as well as a colour (WCAG 1.4.1), eased into place. */
export function FieldError({ id, role, children }: { id?: string; role?: 'alert'; children: ReactNode }) {
  return (
    <p id={id} role={role} className="flex animate-settle items-start gap-1.5 text-sm font-medium text-danger-700">
      <CircleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
