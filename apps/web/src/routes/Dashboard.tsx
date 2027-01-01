import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, dashboardQuerySchema, dayInZone, DASHBOARD_MOVER_DAYS, formatInt, ReportId, formatMoney, formatQtyUnit, Role, type DashboardMover, type DashboardResponse, type LocaleValue, type RoleValue } from '@raseed/shared';
import { useApi } from '../api/queries';
import { useKnownAlertCounts } from '../auth/alertStore';
import { useAuth, useCompanyCurrency, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { BarChart } from '../components/charts/BarChart';
import { NeedsAttention } from '../components/NeedsAttention';
import { SetupChecklist } from '../components/SetupChecklist';
import { displayName } from '../components/itemName';
import { isolateName, isolateValues } from '../components/isolateName';
import { Alert } from '../components/ui/Alert';
import { buttonLinkClass } from '../components/ui/Button';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { TableSkeleton } from '../components/ui/TableSkeleton';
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

type Ranking = 'topMovers' | 'bottomMovers';
/** A line with nothing on it, as tall as the words that will take its place. */
const KEPT_LINE = '\u00a0';

/** The way on from a card, at its foot. */
const CARD_LINK = 'mt-3 flex min-h-11 w-fit items-center text-md font-semibold text-brand-700 underline-offset-4 transition duration-150 hover:text-brand-800 hover:underline';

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

  const [shown, setShown] = useState<Ranking>('topMovers');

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

  // A zero has no price to be provisional about.
  const provisional = (value: string | undefined) =>
    data?.provisional && value !== undefined && Number(value) !== 0 ? t('common:dashboard.provisional') : undefined;
  const projectCount = data?.valueByProject.length ?? 0;
  // Known and none urgent, so it can be said; while the tiers are unknown the tile says nothing about them.
  const calm = data !== null && alertCounts !== null && urgent === 0;
  // The line under a figure keeps its place until it is known, or three of them push the page down as they arrive.
  const awaited = companyWide && data === null ? KEPT_LINE : undefined;
  const manager = session.user.role === Role.STORES_MANAGER;
  const showing = data?.[shown] ?? [];

  return (
    <AppShell>
      <Page width="data">
        <PageHeader
          title={t('common:dashboard.title')}
          subtitle={isolateName(t, 'common:dashboard.welcome', session.user.name)}
          // The one thing each of the two roles comes here to do next.
          actions={companyWide && (
            <Link to={manager ? '/movements/new' : '/reports'} className={buttonLinkClass(manager ? 'primary' : 'secondary')}>
              {t(manager ? 'common:nav.movements' : 'common:nav.reports')}
            </Link>
          )}
        />

        {loadError && <Alert tone="error">{loadError}</Alert>}

        {/* M33: the three figures that answer "how are we doing", each with what it is about. How many projects there are is
            said with their value, not as a figure of its own. */}
        <StatStrip>
          <StatTile
            label={t('common:dashboard.stockValue')}
            value={data ? money(data.totalStockValue) : dash}
            unit={data ? currencyLabel : undefined}
            to={companyWide ? valuationLink() : undefined}
            hint={projectCount > 0 ? t('common:dashboard.inProjects', { count: projectCount, n: formatInt(projectCount, locale) }) : awaited}
            note={provisional(data?.totalStockValue)}
            noteTestId="provisional-badge"
          />
          <StatTile
            label={t('common:dashboard.inTransit')}
            value={data ? money(data.inTransitValue) : dash}
            unit={data ? currencyLabel : undefined}
            to={companyWide ? '/transfers?status=IN_TRANSIT' : undefined}
            hint={data ? t('common:dashboard.inTransitHint') : awaited}
            note={provisional(data?.inTransitValue)}
            noteTestId="provisional-badge"
          />
          {/* Red only for urgent alerts (M21): a backlog of follow-ups is counted here but is not an emergency. */}
          <StatTile
            label={t('common:dashboard.openAlerts')}
            value={data ? formatInt(data.openAlertsCount, locale) : dash}
            to="/alerts"
            tone={data && urgent > 0 ? 'danger' : 'default'}
            hint={calm ? t('common:dashboard.noUrgent') : companyWide && (data === null || alertCounts === null) ? KEPT_LINE : undefined}
            note={data && urgent > 0 ? t('common:dashboard.urgentAlerts', { count: urgent, n: formatInt(urgent, locale) }) : undefined}
            noteTone="danger"
            noteTestId="urgent-alerts"
          />
        </StatStrip>

        {companyWide && alertCounts && urgent > 0 && <NeedsAttention counts={alertCounts} />}

        {/* M18 Task 9 (D-173): below the figures while setup is unfinished; it hides itself when done or dismissed. */}
        {companyWide && data?.setup && <SetupChecklist setup={data.setup} role={session.user.role as RoleValue} userId={session.user.id} />}

        {data && projectCount > 0 ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title={t('common:dashboard.valueByProject')}>
              <ul className="space-y-1 text-md">
                {data.valueByProject.map((p) => (
                  <li key={p.projectId}>
                    <Link to={valuationLink(p.projectId)} className="-mx-3 block rounded-control px-3 py-2.5 transition duration-150 hover:bg-slate-50 active:bg-slate-100">
                      <span className="flex items-baseline justify-between gap-3">
                        <bdi className="min-w-0 truncate font-semibold">{p.name}</bdi>
                        <span className="shrink-0 tabular-nums">
                          {money(p.value)}
                          <bdi data-testid="stat-unit" className="ms-1 text-sm text-ink-muted">{currencyLabel}</bdi>
                        </span>
                      </span>
                      {/* The share of the largest, for the eye; the figure beside the name says it. */}
                      <span aria-hidden="true" className="mt-2 block h-2 overflow-hidden rounded-full bg-slate-100">
                        <span className="bar-grow block h-full rounded-full bg-brand-700 dark:bg-brand-600" style={{ width: `${shareOf(p.value, data.valueByProject)}%` }} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Link to={valuationLink()} className={CARD_LINK}>{t('common:dashboard.valueReport')}</Link>
            </Card>

            {/* M33: the two rankings are one card with a switch, and the period sits on the card it changes: the figures
                above are of now, whatever the period. */}
            <Card title={t(`common:dashboard.${shown}`)}>
              <div className="flex flex-wrap items-end gap-3">
                <SegmentedControl
                  name="dashboard-movers"
                  variant="toggle"
                  labelHidden
                  label={t('common:dashboard.moversShow')}
                  value={shown}
                  onChange={(value) => setShown(value as Ranking)}
                  options={[{ value: 'topMovers', label: t('common:dashboard.most') }, { value: 'bottomMovers', label: t('common:dashboard.least') }]}
                />
                <DateRangeFields compact idPrefix="dashboard" today={today} from={from} to={to} onChange={setWindow} fromLabel={t('common:dashboard.from')} toLabel={t('common:dashboard.to')} />
              </div>
              {!windowValid && <p data-testid="dashboard-invalid-range" className="mt-3 text-sm text-ink-muted">{t('common:dashboard.invalidRange')}</p>}
              <p className="mb-3 mt-4 text-sm text-ink-muted">
                {data.moversFrom && data.moversTo
                  ? isolateValues(t, 'common:dashboard.moversRange', { from: <bdi>{data.moversFrom}</bdi>, to: <bdi>{data.moversTo}</bdi> })
                  : t('common:dashboard.moversCaption', { count: DASHBOARD_MOVER_DAYS, days: formatInt(DASHBOARD_MOVER_DAYS, locale) })}
              </p>
              <BarChart
                key={shown}
                rows={rowsOf(showing)}
                dir={dir}
                caption={t(`common:dashboard.${shown}`)}
                headers={{ item: t('common:dashboard.chartItem'), value: t('common:dashboard.chartIssued') }}
                emptyText={t('common:dashboard.noMovers')}
              />
              <Link to={moversLink(data.moversFrom, data.moversTo)} className={CARD_LINK}>{t('common:dashboard.moversReport')}</Link>
            </Card>
          </div>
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
        ) : !loadError ? (
          // The two cards' places, so the page does not jump when the figures come. Keyed: without it React would reuse this
          // box for the cards, and the setup list arriving above would push it down the screen.
          <div key="waiting" className="grid gap-6 lg:grid-cols-2">
            <TableSkeleton rows={4} />
            <TableSkeleton rows={4} />
          </div>
        ) : null}
      </Page>
    </AppShell>
  );
}
