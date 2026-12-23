import { useTranslation } from 'react-i18next';
import { formatInt, type BillingSummary, type LocaleValue } from '@raseed/shared';
import { isolateName } from '../../components/isolateName';

export interface DowngradeBlock {
  activeProjects?: number;
  maxProjects?: number | null;
  projects?: { id: string; name: string }[];
  seatOverflows?: { projectId: string; used: number; total: number }[];
}

/** D-051: the smaller plan does not fit; the lists come from the error details, the words from the locale. */
export function DowngradeBlocked({ block, summary }: { block: DowngradeBlock; summary: BillingSummary }) {
  const { t, i18n } = useTranslation(['billing', 'errors']);
  const locale = i18n.language as LocaleValue;
  const nameOf = (projectId: string) => summary.usage.seats.find((s) => s.projectId === projectId)?.name ?? projectId;
  return (
    <div data-testid="downgrade-blocked" className="space-y-2 rounded-lg border border-warning-700/30 bg-warning-50 p-3 text-sm text-warning-700">
      <p>{t('errors:PLAN_DOWNGRADE_BLOCKED')}</p>
      {block.activeProjects !== undefined && block.maxProjects != null && (
        <p>{t('billing:downgrade.projectsCount', { count: block.activeProjects, active: formatInt(block.activeProjects, locale), max: formatInt(block.maxProjects, locale) })}</p>
      )}
      {(block.projects?.length ?? 0) > 0 && (
        <ul aria-label={t('billing:downgrade.projectsList')} className="list-disc ps-5">
          {block.projects?.map((p) => <li key={p.id}>{p.name}</li>)}
        </ul>
      )}
      {(block.seatOverflows?.length ?? 0) > 0 && (
        <ul aria-label={t('billing:downgrade.seatsList')} className="list-disc ps-5">
          {block.seatOverflows?.map((o) => (
            <li key={o.projectId}>
              {/* Final review M9: the project name isolated, as everywhere else on the page. */}
              {isolateName(t, 'billing:downgrade.seatOver', nameOf(o.projectId), { count: o.used, used: formatInt(o.used, locale), total: formatInt(o.total, locale) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
