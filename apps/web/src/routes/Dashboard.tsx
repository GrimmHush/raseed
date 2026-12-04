import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, DASHBOARD_MOVER_DAYS, formatInt, formatMoney, formatQty, type DashboardMover, type DashboardResponse, type LocaleValue } from '@raseed/shared';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { BarChart } from '../components/charts/BarChart';
import { displayName } from '../components/itemName';
import { isolateName } from '../components/isolateName';
import { Alert } from '../components/ui/Alert';

const TILE = 'rounded-xl border border-slate-200 bg-white p-4';

export function Dashboard() {
  const { t, i18n } = useTranslation(['common']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Only a company-wide role is served the dashboard; everyone else keeps the welcome state.
  const companyWide = session !== null && (COMPANY_WIDE_ROLES as readonly string[]).includes(session.user.role);
  const latest = useRef(0);

  useEffect(() => {
    if (!companyWide) return;
    const mine = ++latest.current;
    api.getDashboard().then(
      (result) => { if (mine === latest.current) { setData(result); setLoadError(null); } },
      (failure) => { if (mine === latest.current) setLoadError(forError(failure)); },
    );
    const ticket = latest;
    return () => { ticket.current++; };
  }, [api, companyWide, forError]);

  if (!session) return null;

  const trialDays = null as number | null; // M6 computes this from the subscription.
  const money = (v: string) => formatMoney(v, locale);
  const dash = '—';
  const rowsOf = (list: DashboardMover[]) =>
    list.map((m) => {
      const name = displayName(m, locale);
      return {
        id: m.itemId,
        label: name,
        value: m.issuedQty,
        display: `${formatQty(m.issuedQty, locale)} ${m.unit}`,
        ariaLabel: `${name}: ${formatQty(m.issuedQty, locale)} ${m.unit}`,
      };
    });
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  const tiles: { key: string; value: string; to?: string }[] = [
    { key: 'stockValue', value: data ? money(data.totalStockValue) : dash },
    { key: 'projects', value: data ? formatInt(data.valueByProject.length, locale) : dash },
    { key: 'openAlerts', value: data ? formatInt(data.openAlertsCount, locale) : dash, to: '/alerts' },
    { key: 'inTransit', value: data ? money(data.inTransitValue) : dash },
  ];

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('common:dashboard.title')}</h1>
        <p className="text-slate-600">{isolateName(t, 'common:dashboard.welcome', session.user.name)}</p>

        {trialDays !== null && <Alert tone="warning">{t('common:subscription.trialing', { days: trialDays })}</Alert>}
        {loadError && <Alert tone="error">{loadError}</Alert>}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {tiles.map((tile) => {
            const body = (
              <>
                <p className="text-sm text-slate-500">{t(`common:dashboard.${tile.key}`)}</p>
                <p className={`mt-1 text-2xl font-bold tabular-nums ${data ? 'text-slate-900' : 'text-slate-400'}`}>{tile.value}</p>
                {data?.provisional && (tile.key === 'stockValue' || tile.key === 'inTransit') && (
                  <span data-testid="provisional-badge" className="mt-1 inline-block rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                    {t('common:dashboard.provisional')}
                  </span>
                )}
              </>
            );
            return tile.to ? (
              <Link key={tile.key} to={tile.to} className={`${TILE} block hover:border-slate-400`}>{body}</Link>
            ) : (
              <div key={tile.key} className={TILE}>{body}</div>
            );
          })}
        </div>

        {data && data.valueByProject.length > 0 ? (
          <>
            <section className={TILE}>
              <h2 className="text-lg font-semibold text-slate-800">{t('common:dashboard.valueByProject')}</h2>
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {data.valueByProject.map((p) => (
                  <li key={p.projectId} className="flex justify-between gap-3 py-1.5">
                    <bdi>{p.name}</bdi>
                    <span className="tabular-nums">{money(p.value)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <div className="grid gap-4 lg:grid-cols-2">
              {(['topMovers', 'bottomMovers'] as const).map((k) => (
                <section key={k} className={TILE}>
                  <h2 className="text-lg font-semibold text-slate-800">{t(`common:dashboard.${k}`)}</h2>
                  <p className="mb-3 text-xs text-slate-500">{t('common:dashboard.moversCaption', { days: formatInt(DASHBOARD_MOVER_DAYS, locale) })}</p>
                  <BarChart rows={rowsOf(data[k])} dir={dir} emptyText={t('common:dashboard.noMovers')} />
                </section>
              ))}
            </div>
          </>
        ) : !companyWide || data ? (
          // A scoped role is never served the figures; a company with no project yet has none to chart
          // (HANDOVER section 16, M0: "empty dashboard"). The tiles above still carry the server's zeros.
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <h2 className="text-lg font-semibold text-slate-800">{t('common:dashboard.emptyTitle')}</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">{t('common:dashboard.emptyBody')}</p>
            {/* Only the roles that may open the guide (STORES_MANAGER, MANAGEMENT) are offered it. */}
            {companyWide && (
              <Link to="/imports/guide" className="mt-3 inline-block text-sm font-semibold text-brand-700 underline hover:text-brand-600">
                {t('common:dashboard.importGuide')}
              </Link>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}
