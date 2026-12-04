import { useTranslation } from 'react-i18next';
import { dayInZone, formatInt, type ImportJobListItem, type LocaleValue } from '@raseed/shared';
import { useCompanyTimeZone } from '../../auth/AuthProvider';
import { Button } from '../ui/Button';

interface ImportHistoryProps {
  items: readonly ImportJobListItem[];
  /** Every project, archived ones included: a past import keeps its project's name. */
  projectNames: ReadonlyMap<string, string>;
  userNames: ReadonlyMap<string, string>;
  onOpen: (id: string) => void;
}

const STATUS_TONE: Record<ImportJobListItem['status'], string> = {
  INVALID: 'text-red-800',
  VALIDATED: 'text-amber-800',
  COMMITTED: 'text-emerald-800',
};

/** Past imports, newest first as the API sends them. The date is the company-zone day (D-024). */
export function ImportHistory({ items, projectNames, userNames, onOpen }: ImportHistoryProps) {
  const { t, i18n } = useTranslation('imports');
  const locale = i18n.language as LocaleValue;
  const timeZone = useCompanyTimeZone();

  return (
    <section aria-labelledby="import-history-title" className="space-y-3">
      <h2 id="import-history-title" className="text-lg font-bold text-slate-900">{t('history.title')}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-slate-600">{t('history.empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                {(['kind', 'project', 'file', 'status', 'rows', 'date', 'who'] as const).map((key) => (
                  <th key={key} scope="col" className={`px-3 py-2 font-semibold text-slate-700 ${key === 'rows' ? 'text-end' : 'text-start'}`}>
                    {t(`history.${key}`)}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2"><span className="sr-only">{t('history.open')}</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((job) => (
                <tr key={job.id} className="border-t border-slate-100">
                  <td className="px-3 py-2">{t(`kinds.${job.kind}`)}</td>
                  <td className="px-3 py-2"><bdi>{job.projectId ? (projectNames.get(job.projectId) ?? '—') : '—'}</bdi></td>
                  <td className="px-3 py-2"><bdi>{job.fileName}</bdi></td>
                  <td className={`px-3 py-2 font-semibold ${STATUS_TONE[job.status]}`}>{t(`status.${job.status}`)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{formatInt(job.rowCount, locale)}</td>
                  <td className="px-3 py-2 tabular-nums">
                    <bdi dir="ltr" /* logical-css-ignore: a day is direction-fixed content */>{dayInZone(job.createdAt, timeZone)}</bdi>
                  </td>
                  <td className="px-3 py-2"><bdi>{userNames.get(job.createdById) ?? '—'}</bdi></td>
                  <td className="px-3 py-2">
                    <Button variant="ghost" className="min-h-11" onClick={() => onOpen(job.id)}>{t('history.open')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
