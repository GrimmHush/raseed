import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { dayInZone, formatInt, type ImportJobListItem, type LocaleValue } from '@raseed/shared';
import { useCompanyTimeZone } from '../../auth/AuthProvider';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../ui/table';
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
        <TableWrap label={t('history.title')}>
          <table className={TABLE}>
            <caption className="sr-only">{t('history.title')}</caption>
            <thead>
              <tr>
                {(['kind', 'project', 'file', 'status', 'rows', 'date', 'who'] as const).map((key) => (
                  <th key={key} scope="col" className={key === 'rows' ? TH_NUM : TH}>
                    {t(`history.${key}`)}
                  </th>
                ))}
                <th scope="col" className={TH}><span className="sr-only">{t('history.open')}</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((job) => (
                <tr key={job.id}>
                  <td className={TD}>{t(`kinds.${job.kind}`)}</td>
                  <td className={TD}><bdi>{job.projectId ? (projectNames.get(job.projectId) ?? '—') : '—'}</bdi></td>
                  <td className={TD}><bdi>{job.fileName}</bdi></td>
                  <td className={TD}><Badge tone={STATUS_TONE[job.status]}>{t(`status.${job.status}`)}</Badge></td>
                  <td className={TD_NUM}>{formatInt(job.rowCount, locale)}</td>
                  <td className={`${TD} tabular-nums`}>
                    <bdi dir="ltr" /* logical-css-ignore: a day is direction-fixed content */>{dayInZone(job.createdAt, timeZone)}</bdi>
                  </td>
                  <td className={TD}><bdi>{userNames.get(job.createdById) ?? '—'}</bdi></td>
                  <td className={TD}>
                    <Button variant="ghost" className="min-h-11" onClick={() => onOpen(job.id)}>{t('history.open')}</Button>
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
