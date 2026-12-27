import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CANCEL_REASONS, formatInt, formatPercent, formatQty, SIGNUP_SOURCES, type LocaleValue, type PlatformMetrics, type PlatformMetricsWeek } from '@raseed/shared';
import { Alert } from '../components/ui/Alert';
import { Card } from '../components/ui/Card';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { TABLE, TABLE_DENSE, TD, TD_NUM, TH, TH_END, TH_WRAPS } from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { usePlatformLoad } from './usePlatformLoad';

/** How many weeks the page asks for (the route's default). */
export const METRICS_WEEKS = 12;

/** The reason keys of a week's `cancelReasons`, in the shared order, then "no reason given". */
const REASON_KEYS = [...CANCEL_REASONS, 'NONE'] as const;

/** The keys of a week's `signupsBySource`: the shared sources, then "not given". */
const SOURCE_KEYS = [...SIGNUP_SOURCES, 'UNKNOWN'] as const;

/** Seventeen figures a week do not fit one table a person can read: they are shown by what they are about. */
const GROUPS = ['growth', 'use', 'money'] as const;
type Group = (typeof GROUPS)[number];

/** The number columns of the weekly table, in order: each reads one field of a week. */
type Column = { key: string; group: Group; cell: (w: PlatformMetricsWeek) => ReactNode };

/**
 * M18 Task 8 (owner answer O1, D-172): the platform metrics, from `GET /platform/metrics`. A KPI row for the last full
 * week, a table of the last 12 weeks (newest first; growth, use or money) and the cancel reasons over them. Counts and codes only; numbers in
 * Western digits in both languages; no chart library. A week the rollup had not run for shows a dash, never 0.
 */
export function Metrics() {
  const { t, i18n } = useTranslation(['platform', 'common']);
  const locale = i18n.language as LocaleValue;
  const { data, error } = usePlatformLoad<PlatformMetrics>(`/platform/metrics?weeks=${METRICS_WEEKS}`);

  // Not counted (the rollup had not run that week): a dash on screen, words for a screen reader. Never 0.
  const dash = (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{t('platform:metrics.noData')}</span>
    </>
  );
  // `== null`: the response is not validated here, and an API one release behind omits the M26 keys (a dash, not a throw).
  const int = (n: number | null) => (n == null ? dash : formatInt(n, locale));
  const kes = (n: number | null) => (n == null ? dash : t('platform:kes', { amount: formatInt(n, locale) }));
  // A share in [0, 1] as a percentage to one place.
  const pct = (n: number | null) => (n == null ? dash : formatPercent(Math.round(n * 1000) / 10, locale));
  // A figure to one place (hours, movements per project).
  const dec = (n: number | null) => (n == null ? dash : formatQty(Math.round(n * 10) / 10, locale));

  const [group, setGroup] = useState<Group>('growth');
  const columns: Column[] = [
    { key: 'signups', group: 'growth', cell: (w) => int(w.signups) },
    { key: 'activationRate', group: 'growth', cell: (w) => pct(w.activationRate) },
    { key: 'activationPending', group: 'growth', cell: (w) => int(w.activationPending) },
    { key: 'trialToPaidRate', group: 'growth', cell: (w) => pct(w.trialToPaidRate) },
    { key: 'medianHoursToFirstMovement', group: 'growth', cell: (w) => dec(w.medianHoursToFirstMovement) },
    { key: 'activeCompanies', group: 'use', cell: (w) => int(w.activeCompanies) },
    { key: 'activeStorekeepers', group: 'use', cell: (w) => int(w.activeStorekeepers) },
    { key: 'movements', group: 'use', cell: (w) => int(w.movements) },
    { key: 'movementsPerActiveProject', group: 'use', cell: (w) => dec(w.movementsPerActiveProject) },
    { key: 'viaQueueShare', group: 'use', cell: (w) => pct(w.viaQueueShare) },
    { key: 'syncIssueRate', group: 'use', cell: (w) => pct(w.syncIssueRate) },
    { key: 'mrrKes', group: 'money', cell: (w) => kes(w.mrrKes) },
    { key: 'newMrrKes', group: 'money', cell: (w) => kes(w.newMrrKes) },
    { key: 'expansionMrrKes', group: 'money', cell: (w) => kes(w.expansionMrrKes) },
    { key: 'contractionMrrKes', group: 'money', cell: (w) => kes(w.contractionMrrKes) },
    { key: 'churnedMrrKes', group: 'money', cell: (w) => kes(w.churnedMrrKes) },
    { key: 'cancellations', group: 'money', cell: (w) => int(w.cancellations) },
  ];

  const weeks = data?.weeks ?? [];
  // The week in progress is the last; the KPI row shows the one before it, the last full week.
  const lastFull = weeks.length >= 2 ? weeks[weeks.length - 2]! : weeks[weeks.length - 1];
  const kpis: { key: string; value: (w: PlatformMetricsWeek) => ReactNode }[] = [
    { key: 'mrrKes', value: (w) => kes(w.mrrKes) },
    { key: 'activeCompanies', value: (w) => int(w.activeCompanies) },
    { key: 'activeStorekeepers', value: (w) => int(w.activeStorekeepers) },
    { key: 'signups', value: (w) => int(w.signups) },
    { key: 'activationRate', value: (w) => pct(w.activationRate) },
    { key: 'viaQueueShare', value: (w) => pct(w.viaQueueShare) },
  ];
  // No week in the range counted (every cancelReasons null): a dash, not 0.
  const anyCounted = weeks.some((w) => w.cancelReasons !== null);
  const sourceTotals = SOURCE_KEYS.map((source) => ({ source, count: weeks.reduce((n, w) => n + (w.signupsBySource?.[source] ?? 0), 0) }));
  const reasonTotals = REASON_KEYS.map((reason) => ({
    reason,
    count: anyCounted ? weeks.reduce((n, w) => n + (w.cancelReasons?.[reason] ?? 0), 0) : null,
  }));

  return (
    <>
      <PageHeader title={t('platform:metrics.title')} subtitle={t('platform:metrics.hint')} />
      {error && <Alert>{error}</Alert>}
      {!data && !error && <LoadingStatus shape="record" rows={8} />}
      {data && lastFull && (
        <>
          <section aria-labelledby="metrics-kpi-title" className="space-y-3">
            <h2 id="metrics-kpi-title" className="text-lg font-semibold text-ink">
              {t('platform:metrics.kpiTitle')} <bdi className="tabular-nums">{lastFull.weekStart}</bdi>
            </h2>
            {/* One panel split by hairlines, as the dashboard's figures are. */}
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-card bg-slate-200 shadow-card md:grid-cols-3">
              {kpis.map((kpi) => (
                <div key={kpi.key} className="bg-card p-4 sm:p-6">
                  <dt className="text-sm text-ink-muted">{t(`platform:metrics.col.${kpi.key}`)}</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums text-ink sm:text-2xl"><bdi>{kpi.value(lastFull)}</bdi></dd>
                </div>
              ))}
            </dl>
          </section>

          <Card title={t('platform:metrics.weeksTitle')}>
            <div className="space-y-4">
              <p className="text-sm text-ink-muted">{t('platform:metrics.weeksHint')}</p>
              <SegmentedControl
                name="metrics-group"
                variant="toggle"
                label={t('platform:metrics.groupLabel')}
                labelHidden
                value={group}
                onChange={(next) => setGroup(next as Group)}
                options={GROUPS.map((value) => ({ value, label: t(`platform:metrics.group.${value}`) }))}
              />
              <TableWrap label={t('platform:metrics.weeksTitle')} className="-mx-5 sm:mx-0">
                <table className={`${TABLE} ${TABLE_DENSE}`}>
                  <caption className="sr-only">{t('platform:metrics.weeksTitle')}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={`${TH} ${TH_WRAPS} sticky start-0 bg-card`}>{t('platform:metrics.col.weekStart')}</th>
                      {columns.filter((c) => c.group === group).map((c) => (
                        <th key={c.key} scope="col" className={`${TH_END} ${TH_WRAPS} min-w-24`}>{t(`platform:metrics.col.${c.key}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...weeks].reverse().map((w) => (
                      <tr key={w.weekStart}>
                        <th scope="row" className={`${TD} sticky start-0 whitespace-nowrap bg-card text-start font-normal tabular-nums`}><bdi>{w.weekStart}</bdi></th>
                        {columns.filter((c) => c.group === group).map((c) => (
                          <td key={c.key} className={`${TD_NUM} whitespace-nowrap`}><bdi>{c.cell(w)}</bdi></td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </div>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Tally
              title={t('platform:metrics.signupSources')}
              hint={t('platform:metrics.signupSourcesHint')}
              rows={sourceTotals.map((r) => ({ key: r.source, label: t(`platform:metrics.source.${r.source}`), value: int(r.count) }))}
            />
            <Tally
              title={t('platform:metrics.reasonsTitle')}
              hint={t('platform:metrics.reasonsHint')}
              rows={reasonTotals.map((r) => ({ key: r.reason, label: t(`platform:metrics.reasons.${r.reason}`), value: int(r.count) }))}
            />
          </div>
        </>
      )}
    </>
  );
}

/** A short list of names and counts. */
function Tally({ title, hint, rows }: { title: string; hint: string; rows: { key: string; label: string; value: ReactNode }[] }) {
  return (
    <Card title={title}>
      <p className="mb-2 text-sm text-ink-muted">{hint}</p>
      <dl className="divide-y divide-slate-100 text-md">
        {rows.map((r) => (
          <div key={r.key} className="flex justify-between gap-4 py-2.5">
            <dt>{r.label}</dt>
            <dd className="font-semibold tabular-nums"><bdi>{r.value}</bdi></dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
