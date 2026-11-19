import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertType, formatInt, formatMoney, formatQty, type LocaleValue } from '@raseed/shared';
import { useApi, type AlertRow } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { displayName } from '../components/itemName';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';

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
      if (a.itemId) return `/items/${a.itemId}/card`;
      return null;
  }
}

/** The alerts page (HANDOVER 7.8, D-027): the server's derived alerts, grouped by type, figures as given. */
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
    if (a.projectName) out.push(`${t('alerts:project')}: ${a.projectName}`);
    if (a.type === AlertType.EDIT_REQUESTS_PENDING) {
      if (a.qty !== undefined) out.push(`${t('alerts:count')}: ${formatInt(Number(a.qty), locale)}`);
    } else if (a.qty !== undefined) out.push(`${t('alerts:qty')}: ${formatQty(a.qty, locale)}`);
    if (a.threshold !== undefined) {
      const planRow = a.type === AlertType.PLAN_REACHED || a.type === AlertType.PLAN_EXCEEDED;
      out.push(`${t(planRow ? 'alerts:planned' : 'alerts:threshold')}: ${formatQty(a.threshold, locale)}`);
    }
    // A calendar day already in the company zone (D-024): shown as given, never re-zoned.
    if (a.date) out.push(`${t('alerts:date')}: ${a.date}`);
    if (a.value !== undefined) out.push(`${t('alerts:value')}: ${formatMoney(a.value, locale)}`);
    return out;
  };

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('alerts:title')}</h1>
        <p className="text-sm text-slate-600">{t('alerts:intro')}</p>
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {alerts && alerts.length === 0 && <p className="text-slate-600">{t('alerts:empty')}</p>}
        {[...groups.entries()].filter(([, rows]) => rows.length > 0).map(([type, rows]) => (
          <section key={type} data-testid="alert-group" aria-labelledby={`alert-h-${type}`} className="space-y-2">
            <h2 id={`alert-h-${type}`} className="text-lg font-semibold text-red-800">
              {KNOWN.includes(type) ? t(`alerts:types.${type}`) : t('alerts:unknownType', { type })}
              <span className="ms-2 text-sm tabular-nums">({rows.length})</span>
            </h2>
            <ul className="divide-y divide-red-100 rounded-xl border border-red-300 bg-red-50">
              {rows.map((a, i) => {
                const to = targetOf(a);
                const name = a.itemId ? displayName({ nameEn: a.itemNameEn ?? null, nameAr: a.itemNameAr ?? null }, locale) : '';
                const label = a.itemCode ? `${a.itemCode}${name ? ` ${name}` : ''}` : name || t('alerts:open');
                return (
                  <li key={i} data-testid="alert-row" className="px-3 py-2.5 text-sm text-red-900">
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
          </section>
        ))}
      </main>
    </div>
  );
}
