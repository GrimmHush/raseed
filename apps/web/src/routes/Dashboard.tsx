import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, dashboardQuerySchema, dayInZone, DASHBOARD_MOVER_DAYS, formatInt, ReportId, formatMoney, formatQtyUnit, type DashboardMover, type DashboardResponse, type LocaleValue, type RoleValue } from '@raseed/shared';
import { useApi } from '../api/queries';
import { useKnownAlertCounts } from '../auth/alertStore';
import { useAuth, useCompanyCurrency, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { BarChart } from '../components/charts/BarChart';
import { SetupChecklist } from '../components/SetupChecklist';
import { displayName } from '../components/itemName';
import { isolateName, isolateValues } from '../components/isolateName';
import { Alert } from '../components/ui/Alert';
import { DateRangeFields, presetRange } from '../components/ui/DateRangeFields';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { useAnnounce } from '../components/ui/LiveAnnouncer';
import { PageHeader } from '../components/ui/PageHeader';
import { StatStrip, StatTile } from '../components/ui/StatTile';
import { Page } from '../components/ui/Page';

/**
 * Checklist 01: every figure links to the report behind it. Reports reads `?report=<id>&projectId=` (STOCK_VALUATION is
 * the valuation report, MOVERS the movers one); Transfers reads `?status=IN_TRANSIT` (its DISPATCHED filter, the
 * transfers the in-transit value sums).
 */
const valuationLink = (projectId?: string) =>
  `/reports?report=${ReportId.STOCK_VALUATION}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`;
/** The movers report, over the window the cards show (M23 T9), so the report opens on the same days. */
const moversLink = (from?: string, to?: string) =>
  `/reports?report=${ReportId.MOVERS}${from && to ? `&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : ''}`;

/** A project's share of the largest one's value, in whole percent: a drawing, so a plain number is exact enough. */
export function shareOf(value: string, all: readonly { value: string }[]): number {
  const largest = Math.max(...all.map((p) => Number(p.value)), 0);
  return largest > 0 ? Math.max(0, Math.round((Number(value) / largest) * 100)) : 0;
}

export function Dashboard() {
  const { t, i18n } = useTranslation(['common']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const currency = useCompanyCurrency();
  const api = useApi();
  const { forError } = useErrorText();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Only a company-wide role is served the dashboard; everyone else keeps the welcome state.
  const companyWide = session !== null && (COMPANY_WIDE_ROLES as readonly string[]).includes(session.user.role);
  const latest = useRef(0);
  // M23 T9 (ruling 10): the movers' window is in the address, not stored. The default is the last 30 company days,
  // worked out here for the fields; the request names a window only when the address carries a valid one (both days,
  // the start not after the end). Anything else (a cleared day, a reversed or garbled pair from a link) asks for the
  // server's own 30 days and says so by the fields, so the "now" figures never give way to a 422 (final review I3).
  const timeZone = useCompanyTimeZone();
  const [params, setParams] = useSearchParams();
  const [today] = useState(() => dayInZone(new Date(), timeZone));
  const preset = presetRange('last30', today);
  const from = params.has('from') ? params.get('from')! : preset.from;
  const to = params.has('to') ? params.get('to')! : preset.to;
  // A link that names one day asks with the default for the other, the day its field shows (as Reports does), so
  // the note below never contradicts the fields. A day cleared by hand stays in the address as `from=` and is invalid.
  const named = params.has('from') || params.has('to');
  const askFrom = named ? from : '';
  const askTo = named ? to : '';
  const asked = useMemo(
    () => ({ ...(askFrom ? { from: askFrom } : {}), ...(askTo ? { to: askTo } : {}) }),
    [askFrom, askTo],
  );
  const windowValid = useMemo(() => dashboardQuerySchema.safeParse(asked).success, [asked]);
  // The note by the fields is said through the screen's live region: a status element that is already filled when it
  // is added to the page (an invalid window in a link) is not reliably announced.
  const announce = useAnnounce();
  useEffect(() => {
    if (companyWide && !windowValid) announce(t('common:dashboard.invalidRange'));
  }, [announce, companyWide, windowValid, t]);
  const setWindow = (range: { from: string; to: string }) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set('from', range.from);
      next.set('to', range.to);
      return next;
    }, { replace: true });
  // The tiers come from the banner's read of the alerts (the dashboard's own figure is only the total). Until that
  // read lands, or if it fails, the tile is neither red nor says "0 urgent": unknown is not none.
  const alertCounts = useKnownAlertCounts(session);
  const urgent = alertCounts?.urgent ?? 0;

  useEffect(() => {
    if (!companyWide) return;
    const mine = ++latest.current;
    api.getDashboard(windowValid ? asked : {}).then(
      (result) => { if (mine === latest.current) { setData(result); setLoadError(null); } },
      (failure) => { if (mine === latest.current) setLoadError(forError(failure)); },
    );
    const ticket = latest;
    return () => { ticket.current++; };
  }, [api, companyWide, forError, asked, windowValid]);

  if (!session) return null;

  const money = (v: string) => formatMoney(v, locale);
  const dash = '—';
  const rowsOf = (list: DashboardMover[]) =>
    list.map((m) => ({
      id: m.itemId,
      label: displayName(m, locale),
      value: m.issuedQty,
      display: formatQtyUnit(m.issuedQty, m.unit, locale),
    }));
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  const currencyLabel = t(`common:currency.${currency}`);

  const provisional = data?.provisional ? t('common:dashboard.provisional') : undefined;
  const tiles: { key: string; value: string; unit?: string; to?: string; tone?: 'default' | 'danger'; note?: string; noteTone?: 'warning' | 'danger'; noteTestId?: string }[] = [
    { key: 'stockValue', value: data ? money(data.totalStockValue) : dash, unit: data ? currencyLabel : undefined, to: companyWide ? valuationLink() : undefined, note: provisional, noteTestId: 'provisional-badge' },
    { key: 'projects', value: data ? formatInt(data.valueByProject.length, locale) : dash, to: companyWide ? '/settings/projects' : undefined },
    // Red only for urgent alerts (M21): a backlog of follow-ups is counted here but is not an emergency.
    {
      key: 'openAlerts',
      value: data ? formatInt(data.openAlertsCount, locale) : dash,
      to: '/alerts',
      tone: data && urgent > 0 ? 'danger' : 'default',
      note: data && urgent > 0 ? t('common:dashboard.urgentAlerts', { count: urgent, n: formatInt(urgent, locale) }) : undefined,
      noteTone: 'danger',
      noteTestId: 'urgent-alerts',
    },
    { key: 'inTransit', value: data ? money(data.inTransitValue) : dash, unit: data ? currencyLabel : undefined, to: companyWide ? '/transfers?status=IN_TRANSIT' : undefined, note: provisional, noteTestId: 'provisional-badge' },
  ];

  return (
    <AppShell>
      <Page width="reading">
        <PageHeader title={t('common:dashboard.title')} subtitle={isolateName(t, 'common:dashboard.welcome', session.user.name)} />

        {loadError && <Alert tone="error">{loadError}</Alert>}

        <StatStrip>
          {tiles.map((tile) => (
            <StatTile
              key={tile.key}
              label={t(`common:dashboard.${tile.key}`)}
              value={tile.value}
              unit={tile.unit}
              to={tile.to}
              tone={tile.tone}
              note={tile.note}
              noteTone={tile.noteTone}
              noteTestId={tile.noteTestId}
            />
          ))}
        </StatStrip>

        {/* M18 Task 9 (D-173): below the figures while setup is unfinished; it hides itself when done or dismissed. */}
        {companyWide && data?.setup && <SetupChecklist setup={data.setup} role={session.user.role as RoleValue} userId={session.user.id} />}

        {data && data.valueByProject.length > 0 ? (
          <>
            <Card title={t('common:dashboard.valueByProject')}>
              <ul className="space-y-2 text-md">
                {data.valueByProject.map((p) => (
                  <li key={p.projectId}>
                    <Link to={valuationLink(p.projectId)} className="-mx-3 block rounded-control px-3 py-2.5 transition duration-150 hover:bg-surface">
                      <span className="flex items-baseline justify-between gap-3">
                      <bdi className="font-semibold">{p.name}</bdi>
                      <span className="tabular-nums">
                        {money(p.value)}
                        <bdi data-testid="stat-unit" className="ms-1 text-sm text-ink-muted">{currencyLabel}</bdi>
                      </span>
                      </span>
                      {/* The share of the whole, for the eye; the figure beside the name says it. */}
                      <span aria-hidden="true" className="mt-2 block h-2 overflow-hidden rounded-full bg-brand-50">
                        <span className="block h-full rounded-full bg-brand-700" style={{ width: `${shareOf(p.value, data.valueByProject)}%` }} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <div className="grid gap-3 sm:grid-cols-3">
                <DateRangeFields idPrefix="dashboard" today={today} from={from} to={to} onChange={setWindow} fromLabel={t('common:dashboard.from')} toLabel={t('common:dashboard.to')} />
              </div>
              {!windowValid && <p data-testid="dashboard-invalid-range" className="mt-3 text-sm text-ink-muted">{t('common:dashboard.invalidRange')}</p>}
            </Card>
            <div className="grid gap-4 lg:grid-cols-2">
              {(['topMovers', 'bottomMovers'] as const).map((k) => (
                <Card key={k} title={t(`common:dashboard.${k}`)}>
                  <p className="mb-4 text-sm text-ink-muted">
                    {data.moversFrom && data.moversTo
                      ? isolateValues(t, 'common:dashboard.moversRange', { from: <bdi>{data.moversFrom}</bdi>, to: <bdi>{data.moversTo}</bdi> })
                      : t('common:dashboard.moversCaption', { count: DASHBOARD_MOVER_DAYS, days: formatInt(DASHBOARD_MOVER_DAYS, locale) })}
                  </p>
                  <BarChart
                    rows={rowsOf(data[k])}
                    dir={dir}
                    caption={t(`common:dashboard.${k}`)}
                    headers={{ item: t('common:dashboard.chartItem'), value: t('common:dashboard.chartIssued') }}
                    emptyText={t('common:dashboard.noMovers')}
                  />
                  <Link to={moversLink(data.moversFrom, data.moversTo)} className="mt-3 flex min-h-11 w-fit items-center text-md font-semibold text-brand-700 hover:text-brand-800 hover:underline">
                    {t('common:dashboard.moversReport')}
                  </Link>
                </Card>
              ))}
            </div>
          </>
        ) : !companyWide || data ? (
          // A scoped role is never served the figures; a company with no project yet has none to chart
          // (HANDOVER section 16, M0: "empty dashboard"). The tiles above still carry the server's zeros.
          // The card title is the heading; the body text is the EmptyState's own line.
          <Card title={t('common:dashboard.emptyTitle')}>
            <EmptyState
              title={t('common:dashboard.emptyBody')}
              /* Only the roles that may open the guide (STORES_MANAGER, MANAGEMENT) are offered it. */
              action={companyWide ? (
                <Link to="/imports/guide" className="text-sm font-semibold text-brand-700 underline hover:text-brand-800">
                  {t('common:dashboard.importGuide')}
                </Link>
              ) : undefined}
            />
          </Card>
        ) : null}
      </Page>
    </AppShell>
  );
}
