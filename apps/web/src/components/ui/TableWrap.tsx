import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TABLE_WRAP } from './table';

type TableWrapProps = { children: ReactNode; className?: string } & (
  /** The table's name. The region is called "Table: <label>", so it is never named the same as the
   *  titled Card (itself a region) around it. */
  | { label: string; labelledBy?: never }
  /** The id of an element whose text names the region as it stands. */
  | { labelledBy: string; label?: never }
);

/**
 * A table's horizontal scroll box. It is a named region a keyboard user can tab to, so a table wider
 * than the screen can be scrolled with the arrow keys (WCAG 2.1.1); the global :focus-visible ring
 * shows when it has focus. The table inside still carries its own caption or aria-labelledby.
 */
export function TableWrap({ label, labelledBy, className = '', children }: TableWrapProps) {
  const { t } = useTranslation('common');
  return (
    <div
      role="region"
      // A scrollable region must be focusable for keyboard scrolling (axe scrollable-region-focusable).
      tabIndex={0}
      aria-label={label === undefined ? undefined : t('tableRegion', { name: label })}
      aria-labelledby={labelledBy}
      className={className ? `${TABLE_WRAP} ${className}` : TABLE_WRAP}
    >
      {children}
    </div>
  );
}
