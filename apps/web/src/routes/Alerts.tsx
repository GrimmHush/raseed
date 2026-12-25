import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertType, formatInt, formatMoney, formatQty, type LocaleValue } from '@raseed/shared';
import { useApi, type AlertRow } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { focusMainHeading } from '../components/RouteFocus';
import { displayName } from '../components/itemName';
import { Alert } from '../components/ui/Alert';
import { useAnnounce } from '../components/ui/LiveAnnouncer';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { PriceEntry } from '../components/PriceEntry';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { Page } from '../components/ui/Page';
import { SEVERITY_ORDER, severityOfRow, type Severity } from '../components/alertSeverity';
import { isolateValues } from '../components/isolateName';
import { RetryButton } from '../components/ui/RetryButton';

const KNOWN: readonly string[] = Object.values(AlertType);

/** The link's words for an alert that names no item. */
const OPEN_LABEL: Partial<Record<string, string>> = {
  [AlertType.EDIT_REQUESTS_PENDING]: 'alerts:openRequests',
  [AlertType.EDIT_REQUESTS_DECIDED]: 'alerts:openRequests',
  [AlertType.TRANSFER_OVERDUE]: 'alerts:openTransfer',
  [AlertType.TRANSFER_SHORT]: 'alerts:openTransfer',
};

/** Rows shown per project before "Show all". */
const FIRST_ROWS = 5;

/** Each tier's tone: red for urgent, amber for to check, plain for follow-ups (M21, owner ruling 2026-12-18). */
const TIER_TONE: Record<Severity, { heading: string; list: string; row: string }> = {
  urgent: { heading: 'text-danger-700', list: 'divide-danger-50 border-danger-50 bg-danger-50', row: 'text-danger-700' },
  attention: { heading: 'text-warning-700', list: 'divide-warning-50 border-warning-50 bg-warning-50', row: 'text-warning-700' },
  followUp: { heading: 'text-ink', list: 'divide-slate-200 border-slate-200 bg-white', row: 'text-ink' },
};

/** Where an alert belongs. Unknown future types fall back to whatever ids the row carries, else nowhere. */
function targetOf(a: AlertRow): string | null {
  switch (a.type) {
    case AlertType.PLAN_REACHED:
    case AlertType.PLAN_EXCEEDED:
      // The plan of the alert's own project: the plan page preselects it from the query.
      return a.projectId ? `/plan?projectId=${encodeURIComponent(a.projectId)}` : '/plan';
    case AlertType.EDIT_REQUESTS_PENDING:
    case AlertType.EDIT_REQUESTS_DECIDED:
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
 * The alerts page (HANDOVER 7.8, D-027): the server's derived alerts, grouped by severity tier (most pressing first),
 * then by type in the enum's order, then by project, figures as given. Each known type says what to do about it
 * (checklist 01). A project's long list shows its first rows and a button for the rest.
 */
export function Alerts() {
  const { t, i18n } = useTranslation(['alerts', 'common']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Which type+project lists show every row, and which one just did (its first revealed row takes the focus).
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // The receipt whose price is being typed (D-222). Saving one opens the next in its list, so a page of them is one job.
  const [pricing, setPricing] = useState<string | null>(null);
  const announce = useAnnounce();
  // The save's answer reads what is open now, not what was open when it was sent.
  const pricingNow = useRef(pricing);
  pricingNow.current = pricing;
  // Where the focus goes once a price form closes and no other opens: an id, or the page's heading if it is gone too.
  const [focusId, setFocusId] = useState<string | null>(null);
  useEffect(() => {
    if (focusId === null) return;
    const target = document.getElementById(focusId);
    if (target) target.focus();
    else focusMainHeading();
    setFocusId(null);
  }, [focusId]);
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

  const facts = (a: AlertRow): ReactNode[] => {
    const out: ReactNode[] = [];
    // The project is the row's sub-heading, so it is not repeated here.
    if (a.type === AlertType.EDIT_REQUESTS_PENDING || a.type === AlertType.EDIT_REQUESTS_DECIDED) {
      if (a.qty !== undefined) out.push(t('alerts:facts.count', { value: formatInt(Number(a.qty), locale) }));
    } else if (a.qty !== undefined) out.push(t('alerts:facts.qty', { value: formatQty(a.qty, locale) }));
    if (a.threshold !== undefined) {
      const planRow = a.type === AlertType.PLAN_REACHED || a.type === AlertType.PLAN_EXCEEDED;
      out.push(t(planRow ? 'alerts:facts.planned' : 'alerts:facts.threshold', { value: formatQty(a.threshold, locale) }));
    }
    // A calendar day already in the company zone (D-024): shown as given, never re-zoned. Isolated: after an Arabic word
    // its parts would read the other way round.
    if (a.date) out.push(isolateValues(t, 'alerts:facts.date', { value: <bdi>{a.date}</bdi> }));
    if (a.value !== undefined) out.push(t('alerts:facts.value', { value: formatMoney(a.value, locale) }));
    return out;
  };
  // The first fetch is in flight: the list says so, and its region is busy (an error ends it too).
  const loading = alerts === null && loadError === null;

  return (
    <AppShell>
      <Page width="reading" busy={loading}>
        <PageHeader title={t('alerts:title')} subtitle={t('alerts:intro')} />
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton className="min-h-11" onRetry={() => load()} />
          </div>
        )}
        {loading && <LoadingStatus />}
        {/* Nothing to act on, so no action: alerts clear themselves once the cause is dealt with. */}
        {alerts && alerts.length === 0 && <Card><EmptyState title={t('alerts:empty')} body={t('alerts:emptyNext')} /></Card>}
        {SEVERITY_ORDER.map((severity) => {
          const tierGroups = [...groups.entries()].filter(([type, rows]) => rows.length > 0 && severityOfRow(type) === severity);
          if (tierGroups.length === 0) return null;
          const tone = TIER_TONE[severity];
          return (
            <section key={severity} data-testid="alert-tier" data-severity={severity} aria-labelledby={`alert-tier-${severity}`} className="space-y-3">
              <h2 id={`alert-tier-${severity}`} className="text-lg font-semibold text-ink">{t(`alerts:tiers.${severity}`)}</h2>
              {tierGroups.map(([type, rows]) => (
                <section key={type} data-testid="alert-group" aria-labelledby={`alert-h-${type}`} className="space-y-2 rounded-card bg-white p-5 shadow-card">
                  <h3 id={`alert-h-${type}`} tabIndex={-1} className={`text-base font-semibold ${tone.heading}`}>
                    {KNOWN.includes(type) ? t(`alerts:types.${type}`) : t('alerts:unknownType', { type })}
                    <span className="ms-2 text-sm tabular-nums">({formatInt(rows.length, locale)})</span>
                  </h3>
                  {KNOWN.includes(type) && <p data-testid="alert-todo" className="text-sm text-ink">{t(`alerts:todo.${type}`)}</p>}
                  {byProject(rows).map((bucket) => {
                    const key = `${type}:${bucket.key}`;
                    const open = expanded.has(key);
                    const shown = open ? bucket.rows : bucket.rows.slice(0, FIRST_ROWS);
                    return (
                      <div key={bucket.key} data-testid={bucket.name === null ? undefined : 'alert-project'} className="space-y-1">
                        {bucket.name !== null && (
                          <h4 className="text-sm font-semibold text-ink"><bdi>{bucket.name}</bdi></h4>
                        )}
                        <ul className={`divide-y rounded-control border ${tone.list}`}>
                          {shown.map((a, i) => {
                            const to = targetOf(a);
                            const name = a.itemId ? displayName({ nameEn: a.itemNameEn ?? null, nameAr: a.itemNameAr ?? null }, locale) : '';
                            const label = a.itemCode ? `${a.itemCode}${name ? ` ${name}` : ''}` : name || t(OPEN_LABEL[a.type] ?? 'alerts:open');
                            // The first row the Show all button reveals takes the focus, so the keyboard is not left on nothing.
                            const revealed = i === FIRST_ROWS && focusKey === key;
                            return (
                              <li
                                key={i}
                                data-testid="alert-row"
                                ref={revealed ? (el) => { if (el) { el.focus(); setFocusKey(null); } } : undefined}
                                tabIndex={i === FIRST_ROWS ? -1 : undefined}
                                className={`px-3 py-2.5 text-sm ${tone.row}`}
                              >
                                <div className="space-y-0.5">
                                  {to ? (
                                    <Link to={to} className="inline-flex min-h-6 items-center font-semibold underline coarse:min-h-11"><bdi>{label}</bdi></Link>
                                  ) : (
                                    <span className="font-semibold"><bdi>{label}</bdi></span>
                                  )}
                                  <p className="tabular-nums">{facts(a).map((f, j) => <span key={j} className="me-3 inline-block"><bdi>{f}</bdi></span>)}</p>
                                </div>
                                {a.type === AlertType.PRICE_PENDING && a.movementId && (pricing === a.movementId ? (
                                  <div className="mt-2">
                                    <PriceEntry
                                      key={a.movementId}
                                      row={{ id: a.movementId }}
                                      onSettled={(notice) => {
                                        announce(notice);
                                        setAlerts((current) => current?.filter((other) => other !== a) ?? null);
                                        // Another row's form was opened meanwhile: it keeps its text and the focus.
                                        if (pricingNow.current !== a.movementId) return;
                                        const next = bucket.rows[bucket.rows.indexOf(a) + 1]?.movementId ?? null;
                                        setPricing(next);
                                        if (next === null) setFocusId(`alert-h-${type}`);
                                      }}
                                      onCancel={() => { setPricing(null); setFocusId(`price-${a.movementId}`); }}
                                    />
                                  </div>
                                ) : (
                                  <Button
                                    id={`price-${a.movementId}`}
                                    writes
                                    variant="secondary"
                                    size="sm"
                                    className="mt-2"
                                    aria-label={t('alerts:enterPriceLabel', { item: label })}
                                    onClick={() => setPricing(a.movementId!)}
                                  >
                                    {t('alerts:enterPrice')}
                                  </Button>
                                ))}
                              </li>
                            );
                          })}
                        </ul>
                        {!open && bucket.rows.length > FIRST_ROWS && (
                          <Button
                            variant="ghost"
                            size="sm"
                            data-testid="alert-show-all"
                            onClick={() => {
                              setExpanded((prev) => new Set(prev).add(key));
                              setFocusKey(key);
                            }}
                          >
                            {t('alerts:showAll', { n: formatInt(bucket.rows.length, locale) })}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </section>
              ))}
            </section>
          );
        })}
      </Page>
    </AppShell>
  );
}
