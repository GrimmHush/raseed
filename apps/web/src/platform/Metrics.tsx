import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CANCEL_REASONS, formatInt, formatPercent, formatQty, SIGNUP_SOURCES, type LocaleValue, type PlatformMetrics, type PlatformMetricsWeek } from '@raseed/shared';
import { Alert } from '../components/ui/Alert';
import { TableWrap } from '../components/ui/TableWrap';
import { usePlatformLoad } from './usePlatformLoad';

/** How many weeks the page asks for (the route's default). */
export const METRICS_WEEKS = 12;

const th = 'p-2 text-start font-semibold text-ink-muted';
const thNum = 'p-2 text-end font-semibold text-ink-muted';
const td = 'p-2 align-top whitespace-nowrap';
const tdNum = `${td} text-end tabular-nums`;

/** The reason keys of a week's `cancelReasons`, in the shared order, then "no reason given". */
const REASON_KEYS = [...CANCEL_REASONS, 'NONE'] as const;

/** The keys of a week's `signupsBySource`: the shared sources, then "not given". */
const SOURCE_KEYS = [...SIGNUP_SOURCES, 'UNKNOWN'] as const;

/** The number columns of the weekly table, in order: each reads one field of a week. */
type Column = { key: string; cell: (w: PlatformMetricsWeek) => ReactNode };

/**
 * M18 Task 8 (owner answer O1, D-172): the platform metrics, from `GET /platform/metrics`. A KPI row for the last full
 * week, a table of the last 12 weeks (newest first) and the cancel reasons over them. Counts and codes only; numbers in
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

  const columns: Column[] = [
    { key: 'signups', cell: (w) => int(w.signups) },
    { key: 'activationRate', cell: (w) => pct(w.activationRate) },
    { key: 'activationPending', cell: (w) => int(w.activationPending) },
    { key: 'trialToPaidRate', cell: (w) => pct(w.trialToPaidRate) },
    { key: 'medianHoursToFirstMovement', cell: (w) => dec(w.medianHoursToFirstMovement) },
    { key: 'activeCompanies', cell: (w) => int(w.activeCompanies) },
    { key: 'activeStorekeepers', cell: (w) => int(w.activeStorekeepers) },
    { key: 'movements', cell: (w) => int(w.movements) },
    { key: 'movementsPerActiveProject', cell: (w) => dec(w.movementsPerActiveProject) },
    { key: 'viaQueueShare', cell: (w) => pct(w.viaQueueShare) },
    { key: 'syncIssueRate', cell: (w) => pct(w.syncIssueRate) },
    { key: 'mrrKes', cell: (w) => kes(w.mrrKes) },
    { key: 'newMrrKes', cell: (w) => kes(w.newMrrKes) },
    { key: 'expansionMrrKes', cell: (w) => kes(w.expansionMrrKes) },
    { key: 'contractionMrrKes', cell: (w) => kes(w.contractionMrrKes) },
    { key: 'churnedMrrKes', cell: (w) => kes(w.churnedMrrKes) },
    { key: 'cancellations', cell: (w) => int(w.cancellations) },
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
    <section aria-labelledby="metrics-title" className="space-y-4">
      <h1 id="metrics-title" className="text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('platform:metrics.title')}</h1>
      <p className="text-sm text-ink-muted">{t('platform:metrics.hint')}</p>
      {error && <Alert>{error}</Alert>}
      {!data && !error && <p className="text-sm text-ink-muted">{t('platform:loading')}</p>}
      {data && lastFull && (
        <>
          <section aria-labelledby="metrics-kpi-title" className="space-y-2">
            <h2 id="metrics-kpi-title" className="text-base font-semibold text-ink">
              {t('platform:metrics.kpiTitle')} <bdi className="tabular-nums">{lastFull.weekStart}</bdi>
            </h2>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {kpis.map((kpi) => (
                <div key={kpi.key} className="rounded-card border border-slate-200 bg-white p-3">
                  <dt className="text-xs font-semibold text-ink-muted">{t(`platform:metrics.col.${kpi.key}`)}</dt>
                  <dd className="mt-1 text-lg font-bold tabular-nums text-ink"><bdi>{kpi.value(lastFull)}</bdi></dd>
                </div>
              ))}
            </dl>
          </section>

          <section aria-labelledby="metrics-weeks-title" className="space-y-2">
            <h2 id="metrics-weeks-title" className="text-base font-semibold text-ink">{t('platform:metrics.weeksTitle')}</h2>
            <p className="text-sm text-ink-muted">{t('platform:metrics.weeksHint')}</p>
            <TableWrap label={t('platform:metrics.weeksTitle')} className="rounded-card border border-slate-200 bg-white">
              <table aria-labelledby="metrics-weeks-title" className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th scope="col" className={th}>{t('platform:metrics.col.weekStart')}</th>
                    {columns.map((c) => (
                      <th key={c.key} scope="col" className={thNum}>{t(`platform:metrics.col.${c.key}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...weeks].reverse().map((w) => (
                    <tr key={w.weekStart} className="border-b border-slate-100 last:border-0">
                      <th scope="row" className={`${td} text-start font-normal tabular-nums`}><bdi>{w.weekStart}</bdi></th>
                      {columns.map((c) => (
                        <td key={c.key} className={tdNum}><bdi>{c.cell(w)}</bdi></td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </section>

          <section aria-labelledby="metrics-sources-title" className="space-y-2">
            <h2 id="metrics-sources-title" className="text-base font-semibold text-ink">{t('platform:metrics.signupSources')}</h2>
            <p className="text-sm text-ink-muted">{t('platform:metrics.signupSourcesHint')}</p>
            <TableWrap label={t('platform:metrics.signupSources')} className="rounded-card border border-slate-200 bg-white">
              <table aria-labelledby="metrics-sources-title" className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th scope="col" className={th}>{t('platform:metrics.col.source')}</th>
                    <th scope="col" className={thNum}>{t('platform:metrics.col.signupCount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sourceTotals.map((r) => (
                    <tr key={r.source} className="border-b border-slate-100 last:border-0">
                      <th scope="row" className={`${td} text-start font-normal`}>{t(`platform:metrics.source.${r.source}`)}</th>
                      <td className={tdNum}><bdi>{int(r.count)}</bdi></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </section>

          <section aria-labelledby="metrics-reasons-title" className="space-y-2">
            <h2 id="metrics-reasons-title" className="text-base font-semibold text-ink">{t('platform:metrics.reasonsTitle')}</h2>
            <p className="text-sm text-ink-muted">{t('platform:metrics.reasonsHint')}</p>
            <TableWrap label={t('platform:metrics.reasonsTitle')} className="rounded-card border border-slate-200 bg-white">
              <table aria-labelledby="metrics-reasons-title" className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200">
                    <th scope="col" className={th}>{t('platform:metrics.col.reason')}</th>
                    <th scope="col" className={thNum}>{t('platform:metrics.col.companyWeeks')}</th>
                  </tr>
                </thead>
                <tbody>
                  {reasonTotals.map((r) => (
                    <tr key={r.reason} className="border-b border-slate-100 last:border-0">
                      <th scope="row" className={`${td} text-start font-normal`}>{t(`platform:metrics.reasons.${r.reason}`)}</th>
                      <td className={tdNum}><bdi>{int(r.count)}</bdi></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </section>
        </>
      )}
    </section>
  );
}
