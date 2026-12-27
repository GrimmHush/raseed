/* Explicit ARIA roles on purpose: display:block/flex on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { dayInZone, formatInt, type ImportJobListItem, type LocaleValue } from '@raseed/shared';
import { useCompanyTimeZone } from '../../auth/AuthProvider';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { cellLabel } from '../ui/cellLabel';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD_STICKY, STACK_TR, TABLE, TH, TH_NUM,
} from '../ui/table';
import { TableWrap } from '../ui/TableWrap';

interface ImportHistoryProps {
  items: readonly ImportJobListItem[];
  /** Every project, archived ones included: a past import keeps its project's name. */
  projectNames: ReadonlyMap<string, string>;
  userNames: ReadonlyMap<string, string>;
  onOpen: (id: string) => void;
}

const STATUS_TONE: Record<ImportJobListItem['status'], 'danger' | 'warning' | 'success' | 'neutral'> = {
  INVALID: 'danger',
  VALIDATED: 'warning',
  COMMITTED: 'success',
  REVERSED: 'neutral',
};

/** Past imports, newest first as the API sends them. The date is the company-zone day (D-024). */
export function ImportHistory({ items, projectNames, userNames, onOpen }: ImportHistoryProps) {
  const { t, i18n } = useTranslation('imports');
  const locale = i18n.language as LocaleValue;
  const timeZone = useCompanyTimeZone();

  return (
    <Card title={t('history.title')}>
      {items.length === 0 ? (
        <EmptyState
          title={t('history.empty')}
          body={t('history.emptyNext')}
          action={<Link to="/imports/guide" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline hover:text-brand-800">{t('history.openGuide')}</Link>}
        />
      ) : (
        <TableWrap label={t('history.title')} sticky className="-mx-4 sm:mx-0">
          {/* Explicit roles: display:block on table parts drops their semantics in Safari (as on the item list, M21). */}
          <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
            <caption className="sr-only">{t('history.title')}</caption>
            <thead role="rowgroup" className={STACK_THEAD_STICKY}>
              <tr role="row">
                {(['kind', 'project', 'file', 'status', 'rows', 'date', 'who'] as const).map((key) => (
                  <th key={key} role="columnheader" scope="col" className={key === 'rows' ? TH_NUM : TH}>
                    {t(`history.${key}`)}
                  </th>
                ))}
                <th role="columnheader" scope="col" className={TH}><span className="sr-only">{t('history.open')}</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup" className={STACK_TBODY}>
              {items.map((job) => (
                <tr key={job.id} role="row" className={STACK_TR}>
                  <td role="cell" className={`${STACK_TD} ${STACK_LABEL}`} {...cellLabel(t('history.kind'))}>{t(`kinds.${job.kind}`)}</td>
                  <td role="cell" className={`${STACK_TD} ${STACK_HIDE}`}><bdi>{job.projectId ? (projectNames.get(job.projectId) ?? '—') : '—'}</bdi></td>
                  <td role="cell" className={`${STACK_TD} order-first sm:order-none ${STACK_FULL} break-words font-semibold sm:font-normal`}><bdi>{job.fileName}</bdi></td>
                  <td role="cell" className={`${STACK_TD} ${STACK_LABEL}`} {...cellLabel(t('history.status'))}><Badge tone={STATUS_TONE[job.status]}>{t(`status.${job.status}`)}</Badge></td>
                  <td role="cell" className={`${STACK_TD_NUM} ${STACK_HIDE}`}>{formatInt(job.rowCount, locale)}</td>
                  <td role="cell" className={`${STACK_TD} tabular-nums ${STACK_LABEL}`} {...cellLabel(t('history.date'))}>
                    <bdi dir="ltr" /* logical-css-ignore: a day is direction-fixed content */>{dayInZone(job.createdAt, timeZone)}</bdi>
                  </td>
                  <td role="cell" className={`${STACK_TD} ${STACK_HIDE}`}><bdi>{userNames.get(job.createdById) ?? '—'}</bdi></td>
                  <td role="cell" className={`${STACK_TD} self-end`}>
                    <Button variant="secondary" size="sm" className="min-h-11" onClick={() => onOpen(job.id)}>{t('history.open')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Card>
  );
}
