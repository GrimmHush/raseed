import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertType, formatInt, formatMoney, formatQty, type LocaleValue } from '@raseed/shared';
import { useApi, type AlertRow } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { displayName } from '../components/itemName';
import { Alert } from '../components/ui/Alert';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';

const KNOWN: readonly string[] = Object.values(AlertType);

/** Where an alert belongs. Unknown future types fall back to whatever ids the row carries, else nowhere. */
function targetOf(a: AlertRow): string | null {
  switch (a.type) {
    case AlertType.PLAN_REACHED:
    case AlertType.PLAN_EXCEEDED:
      // The plan of the alert's own project: the plan page preselects it from the query.
      return a.projectId ? `/plan?projectId=${encodeURIComponent(a.projectId)}` : '/plan';
    case AlertType.EDIT_REQUESTS_PENDING:
      return '/edit-requests';
    default:
      if (a.transferId) return `/transfers/${a.transferId}`;
      // The card of the alert's own project: ItemCard reads its project filter from the query.
      if (a.itemId) return `/items/${a.itemId}/card${a.projectId ? `?projectId=${encodeURIComponent(a.projectId)}` : ''}`;
      return null;
  }
}

/**
 * One type's rows split by project, in the order the server sent them. A company-wide alert (no project)
 * is its own bucket with no name, so it gets no sub-heading.
 */
function byProject(rows: AlertRow[]): Array<{ key: string; name: string | null; rows: AlertRow[] }> {
  const buckets = new Map<string, { key: string; name: string | null; rows: AlertRow[] }>();
  for (const a of rows) {
    const key = a.projectId ?? '';
    const bucket = buckets.get(key) ?? { key, name: a.projectId ? (a.projectName ?? null) : null, rows: [] };
    bucket.rows.push(a);
    buckets.set(key, bucket);
  }
  return [...buckets.values()];
}

/**
 * The alerts page (HANDOVER 7.8, D-027): the server's derived alerts, grouped by type and then by project,
 * figures as given. Each known type says what to do about it (checklist 01).
 */
export function Alerts() {
  const { t, i18n } = useTranslation(['alerts', 'common']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const latest = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const result = await api.listAlerts();
      if (!mounted.current || mine !== latest.current) return;
      setAlerts(Array.isArray(result?.alerts) ? result.alerts : []);
      setLoadError(null);
    } catch (failure) {
      if (!mounted.current || mine !== latest.current) return;
      setAlerts(null);
      setLoadError(forError(failure));
    }
  }, [api, forError]);
  const signedIn = session !== null;
  useEffect(() => {
    if (signedIn) void load();
  }, [load, signedIn]);

  if (!session) return null;

  const groups = new Map<string, AlertRow[]>();
  for (const type of KNOWN) groups.set(type, []);
  for (const a of alerts ?? []) {
    const list = groups.get(a.type) ?? [];
    list.push(a);
    groups.set(a.type, list);
  }

  const facts = (a: AlertRow): string[] => {
    const out: string[] = [];
    // The project is the row's sub-heading, so it is not repeated here.
    if (a.type === AlertType.EDIT_REQUESTS_PENDING) {
      if (a.qty !== undefined) out.push(t('alerts:facts.count', { value: formatInt(Number(a.qty), locale) }));
    } else if (a.qty !== undefined) out.push(t('alerts:facts.qty', { value: formatQty(a.qty, locale) }));
    if (a.threshold !== undefined) {
      const planRow = a.type === AlertType.PLAN_REACHED || a.type === AlertType.PLAN_EXCEEDED;
      out.push(t(planRow ? 'alerts:facts.planned' : 'alerts:facts.threshold', { value: formatQty(a.threshold, locale) }));
    }
    // A calendar day already in the company zone (D-024): shown as given, never re-zoned.
    if (a.date) out.push(t('alerts:facts.date', { value: a.date }));
    if (a.value !== undefined) out.push(t('alerts:facts.value', { value: formatMoney(a.value, locale) }));
    return out;
  };
  // The first fetch is in flight: the list says so, and its region is busy (an error ends it too).
  const loading = alerts === null && loadError === null;

  return (
    <AppShell>
      <main id="main" aria-busy={loading || undefined} className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <PageHeader title={t('alerts:title')} subtitle={t('alerts:intro')} />
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {loading && <LoadingStatus />}
        {/* Nothing to act on, so no action: alerts clear themselves once the cause is dealt with. */}
        {alerts && alerts.length === 0 && <Card><EmptyState title={t('alerts:empty')} body={t('alerts:emptyNext')} /></Card>}
        {[...groups.entries()].filter(([, rows]) => rows.length > 0).map(([type, rows]) => (
          <section key={type} data-testid="alert-group" aria-labelledby={`alert-h-${type}`} className="space-y-2 rounded-card border border-slate-200 bg-white p-4 shadow-card">
            <h2 id={`alert-h-${type}`} className="text-base font-semibold text-danger-700">
              {KNOWN.includes(type) ? t(`alerts:types.${type}`) : t('alerts:unknownType', { type })}
              <span className="ms-2 text-sm tabular-nums">({formatInt(rows.length, locale)})</span>
            </h2>
            {KNOWN.includes(type) && <p data-testid="alert-todo" className="text-sm text-ink">{t(`alerts:todo.${type}`)}</p>}
            {byProject(rows).map((bucket) => (
              <div key={bucket.key} data-testid={bucket.name === null ? undefined : 'alert-project'} className="space-y-1">
                {bucket.name !== null && (
                  <h3 className="text-sm font-semibold text-ink"><bdi>{bucket.name}</bdi></h3>
                )}
                <ul className="divide-y divide-danger-50 rounded-control border border-danger-50 bg-danger-50">
                  {bucket.rows.map((a, i) => {
                    const to = targetOf(a);
                    const name = a.itemId ? displayName({ nameEn: a.itemNameEn ?? null, nameAr: a.itemNameAr ?? null }, locale) : '';
                    const label = a.itemCode ? `${a.itemCode}${name ? ` ${name}` : ''}` : name || t('alerts:open');
                    return (
                      <li key={i} data-testid="alert-row" className="px-3 py-2.5 text-sm text-danger-700">
                        <div className="space-y-0.5">
                          {to ? (
                            <Link to={to} className="font-semibold underline"><bdi>{label}</bdi></Link>
                          ) : (
                            <span className="font-semibold"><bdi>{label}</bdi></span>
                          )}
                          <p className="tabular-nums">{facts(a).map((f, j) => <span key={j} className="me-3 inline-block"><bdi>{f}</bdi></span>)}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </main>
    </AppShell>
  );
}
