/* Explicit ARIA roles on purpose: display:grid on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { dec, type LocaleValue, type StockCountLine } from '@raseed/shared';
import { displayName } from '../itemName';
import { Badge } from '../ui/Badge';
import { Money, Quantity } from '../ui/Figures';
import {
  STACK_FULL, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD, STACK_TR, TABLE, TH, TH_NUM, cellLabel,
} from '../ui/table';
import { TableWrap } from '../ui/TableWrap';

export interface DifferenceRow {
  id: string;
  item: StockCountLine['item'];
  /** What the books held when it was counted; only the review has it. */
  bookQty?: string;
  countedQty: string;
  difference: string;
  value: string | null;
  enteredSince?: boolean;
  /** When it was counted, ready to read; only the review has it. */
  countedAt?: string;
  voided?: boolean;
}

/** Counted items beside the books: those that differ, and the others on request. */
export function DifferencesTable({ rows, projectId, label, recount }: {
  rows: readonly DifferenceRow[];
  projectId: string;
  label: string;
  /** What a marked line offers beside its warning. */
  recount?: (row: DifferenceRow) => ReactNode;
}) {
  const { t, i18n } = useTranslation('counts');
  const locale = i18n.language as LocaleValue;
  const [all, setAll] = useState(false);
  // A line whose books changed since it was counted is shown even when it agrees: that is what the mark is for.
  const shown = all ? rows : rows.filter((row) => row.enteredSince || !dec(row.difference).isZero());
  const withBook = rows.some((row) => row.bookQty !== undefined);
  const figure = `${STACK_TD_NUM} ${STACK_LABEL}`;
  return (
    <div className="space-y-3">
      <label className="flex min-h-11 w-fit items-center gap-2 text-sm text-ink">
        <input type="checkbox" className="size-5 accent-brand-700" checked={all} onChange={(event) => setAll(event.target.checked)} />
        {t('table.all')}
      </label>
      {shown.length === 0 ? <p className="text-sm text-ink-muted">{t('table.none')}</p> : (
        <TableWrap label={label} className="-mx-4 sm:mx-0">
          <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
            <caption className="sr-only">{label}</caption>
            <thead role="rowgroup" className={STACK_THEAD}>
              <tr role="row">
                <th role="columnheader" scope="col" className={TH}>{t('table.item')}</th>
                {withBook && <th role="columnheader" scope="col" className={TH_NUM}>{t('table.book')}</th>}
                <th role="columnheader" scope="col" className={TH_NUM}>{t('table.counted')}</th>
                <th role="columnheader" scope="col" className={TH_NUM}>{t('table.difference')}</th>
                <th role="columnheader" scope="col" className={TH_NUM}>{t('table.value')}</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className={STACK_TBODY}>
              {shown.map((row) => (
                <tr key={row.id} role="row" className={STACK_TR}>
                  <td role="cell" className={`${STACK_TD} ${STACK_FULL}`}>
                    <Link to={`/items/${row.item.id}/card?projectId=${projectId}`} className="inline-flex min-h-11 flex-col justify-center text-brand-700 hover:underline sm:min-h-0">
                      <span className="font-mono text-xs font-semibold"><bdi>{row.item.code}</bdi></span>
                      <span><bdi>{displayName(row.item, locale)}</bdi></span>
                    </Link>
                    {row.voided && <span className="ms-2"><Badge tone="neutral">{t('table.voided')}</Badge></span>}
                    {row.countedAt && <p className="text-xs text-ink-muted">{t('table.at', { when: row.countedAt })}</p>}
                    {row.enteredSince && (
                      <div className="space-y-1">
                        <p className="text-sm text-warning-700">{t('table.since')}</p>
                        {recount?.(row)}
                      </div>
                    )}
                  </td>
                  {withBook && <td role="cell" className={figure} {...cellLabel(t('table.book'))}><Quantity value={row.bookQty ?? null} unit={row.item.unit} /></td>}
                  <td role="cell" className={figure} {...cellLabel(t('table.counted'))}><Quantity value={row.countedQty} unit={row.item.unit} /></td>
                  <td role="cell" className={`${figure} ${dec(row.difference).isNegative() && !dec(row.difference).isZero() ? 'font-semibold text-danger-700' : ''}`} {...cellLabel(t('table.difference'))}>
                    <Quantity value={row.difference} unit={row.item.unit} />
                  </td>
                  <td role="cell" className={figure} {...cellLabel(t('table.value'))}><Money value={row.value} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
