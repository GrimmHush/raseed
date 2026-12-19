import type { ReactNode } from 'react';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useAnnounce } from './LiveAnnouncer';
import type { SortDir, SortState } from './sorting';
import { TH_BASE_NO_PAD } from './table';

/** Says "Sorted by <column>, ascending|descending" through the live region. */
export function useSortAnnouncer(): (columnLabel: string, dir: SortDir) => void {
  const { t } = useTranslation('common');
  const announce = useAnnounce();
  return useCallback(
    (column, dir) => announce(t('table.sorted', { column, direction: t(dir === 'asc' ? 'table.ascending' : 'table.descending') })),
    [announce, t],
  );
}

/**
 * A column header that sorts. `aria-sort` is set on the sorted column only (APG). The icon points up or down,
 * never start or end, so it reads the same in Arabic. The button's name is the label alone;
 * the sort is announced by `useSortAnnouncer`.
 */
export function SortableTh({
  label,
  sortKey,
  sort,
  onSort,
  align = 'start',
  className = '',
  role,
}: {
  label: ReactNode;
  sortKey: string;
  sort: SortState | null;
  onSort: (key: string) => void;
  align?: 'start' | 'end';
  className?: string;
  role?: 'columnheader';
}) {
  const active = sort !== null && sort.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      role={role}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={`${TH_BASE_NO_PAD} ${align === 'end' ? 'text-end' : 'text-start'} ${className}`.trim()}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`flex w-full items-center gap-1 px-3 py-2 uppercase tracking-wide coarse:min-h-11 rtl:normal-case rtl:tracking-normal ${align === 'end' ? 'justify-end text-end' : 'justify-start text-start'}`}
      >
        <span>{label}</span>
        <Icon aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${active ? '' : 'opacity-60'}`} />
      </button>
    </th>
  );
}
