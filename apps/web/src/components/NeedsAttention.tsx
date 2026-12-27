import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useApi, type AlertRow } from '../api/queries';
import type { AlertCounts } from '../auth/alertStore';
import { targetOf, useAlertWords } from './alertRow';
import { severityOfRow } from './alertSeverity';
import { Card } from './ui/Card';
import { TableSkeleton } from './ui/TableSkeleton';

const SHOWN = 4;

/** The first of each kind, then the rest in the server's order: twenty low items do not hide one missing transfer. */
export function pickUrgent(alerts: readonly AlertRow[], max = SHOWN): AlertRow[] {
  const urgent = alerts.filter((a) => severityOfRow(a.type) === 'urgent');
  const kinds = new Set<string>();
  const first = urgent.filter((a) => !kinds.has(a.type) && kinds.add(a.type));
  return [...first, ...urgent.filter((a) => !first.includes(a))].slice(0, max);
}

/**
 * The most urgent alerts by name, on the dashboard (D-223). Rendered only while something is urgent; the counts say so
 * before the rows are read, so their places are kept. A failed read shows nothing here: the tile above has the number.
 */
export function NeedsAttention({ counts }: { counts: AlertCounts }) {
  const { t } = useTranslation(['alerts', 'common']);
  const api = useApi();
  const { labelNode, factsOf } = useAlertWords();
  const [rows, setRows] = useState<AlertRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  // `counts` is a new object after each read of the alerts, so the names are as new as the number.
  useEffect(() => {
    let live = true;
    api.listAlerts().then(
      ({ alerts }) => { if (live) { setRows(pickUrgent(alerts)); setFailed(false); } },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [api, counts]);

  if (rows === null ? failed : rows.length === 0) return null;
  return (
    <Card title={t('alerts:needsAttention')}>
      {rows === null ? <TableSkeleton rows={Math.min(counts.urgent, SHOWN)} /> : (
        <ul data-testid="needs-attention" className="space-y-1 text-md">
          {rows.map((a, i) => (
            <li key={i}>
              <Link to={targetOf(a) ?? '/alerts'} className="-mx-3 flex flex-wrap items-baseline justify-between gap-x-4 rounded-control px-3 py-2.5 transition duration-150 hover:bg-slate-50 active:bg-slate-100">
                <span className="min-w-0">
                  <span className="font-semibold text-ink">{labelNode(a)}</span>
                  <span className="block text-sm text-ink-muted">
                    <span className="font-semibold text-danger-700">{t(`alerts:types.${a.type}`)}</span>
                    {a.projectName && <>{t('common:nav.listSeparator')}<bdi>{a.projectName}</bdi></>}
                  </span>
                </span>
                <span className="text-sm tabular-nums text-ink-muted">{factsOf(a).map((fact, j) => <bdi key={j} className="me-3 inline-block">{fact}</bdi>)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link to="/alerts" className="mt-3 flex min-h-11 w-fit items-center text-md font-semibold text-brand-700 underline-offset-4 transition duration-150 hover:text-brand-800 hover:underline">
        {t('alerts:seeAll')}
      </Link>
    </Card>
  );
}
