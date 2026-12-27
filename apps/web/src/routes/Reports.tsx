/* Stacks as cards below sm: display:block drops table semantics in Safari, so every element states its ARIA role. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import {
  COMPANY_WIDE_ROLES,
  dayInZone,
  formatInt,
  formatMoney,
  formatPercent,
  formatQty,
  isCompanyWideReport,
  isPeriodReport,
  reportQuerySchemaFor,
  reportsFor,
  ReportId,
  type LocaleValue,
  type ReportIdValue,
  type ReportQuery,
  type RoleValue,
} from '@raseed/shared';
import { useApi, type Project, type ReportColumn, type ReportResult } from '../api/queries';
import { useAuth, useCompanyCurrency, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { ensureLocale } from '../i18n';
import { AppShell } from '../components/shell/AppShell';
import { displayName } from '../components/itemName';
import { useDownload } from '../components/useDownload';
import { usePersistedFilters } from '../components/usePersistedFilters';
import { WINDOW_THRESHOLD, usePrinting, useWindowedRows } from '../components/useWindowedRows';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DateRangeFields, periodChipText, presetRange } from '../components/ui/DateRangeFields';
import { FilterChips, type FilterChip } from '../components/ui/FilterChips';
import { useAnnounce } from '../components/ui/LiveAnnouncer';
import { PageHeader } from '../components/ui/PageHeader';
import { SelectField } from '../components/ui/SelectField';
import { SortableTh, useSortAnnouncer } from '../components/ui/SortableTh';
import { nextSort, parseSort, sortRows, type SortKind, type SortState } from '../components/ui/sorting';
import { cellLabel } from '../components/ui/cellLabel';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_THEAD_STICKY, STACK_TR, TABLE, TD, TH, THEAD_STICKY,
} from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { Page } from '../components/ui/Page';
import { LoadingStatus } from '../components/ui/LoadingStatus';

/** A windowed table's row height in px: every rendered row is pinned to at least this (M17-o). The hook measures
 *  the first rendered row once and uses that instead when it differs, e.g. under a larger root font (M18, D-176). */
const ROW_HEIGHT = 44;

/** The filters a report remembers per user (M23); the window and the sort live in the address only. */
const PERSISTED = ['report', 'projectId'] as const;

const isNumeric = (kind: ReportColumn['kind']) => kind === 'qty' || kind === 'money' || kind === 'percent' || kind === 'int';

const sortKindOf = (kind: ReportColumn['kind']): SortKind => (isNumeric(kind) ? 'number' : kind === 'date' || kind === 'datetime' ? 'date' : 'text');

/** A subtotal row has no place in a sorted list, and a sectioned report is several lists: neither offers a sort. */
const isSortable = (result: ReportResult) => !result.sections?.length && !result.rows.some((r) => r.rowKind);

/**
 * One cell, formatted and never computed (D-030): Decimal strings go through the shared formatters
 * (Western digits in both languages), days and times show as the server sent them. The item `name`
 * follows the report's own language (`locale` is `result.locale`, the caller's stored language), like
 * the title and column labels the server sent, when the row carries both names.
 */
export function cellText(column: ReportColumn, row: Record<string, string | null>, locale: LocaleValue): string {
  if (column.key === 'name' && row.rowKind !== 'SUBTOTAL' && (row.nameEn || row.nameAr)) {
    return displayName({ nameEn: row.nameEn ?? null, nameAr: row.nameAr ?? null }, locale);
  }
  return valueText(column.kind, row[column.key], locale);
}

function valueText(kind: ReportColumn['kind'], raw: string | null | undefined, locale: LocaleValue): string {
  if (raw === null || raw === undefined || raw === '') return '';
  switch (kind) {
    case 'qty': return formatQty(raw, locale);
    case 'money': return formatMoney(raw, locale);
    case 'percent': return formatPercent(raw, locale);
    case 'int': return formatInt(Number(raw), locale);
    default: return raw;
  }
}

/** Every role may open this page: each can run at least one report (D-031), and the API enforces scope. */
export function Reports() {
  const { t } = useTranslation('reports');
  const { session } = useAuth();
  const role = session?.user.role as RoleValue | undefined;
  return (
    <AppShell>
      <Page width="data">
        <PageHeader title={t('title')} />
        {role && session && <ReportsBody role={role} homeProjectId={session.user.homeProjectId} />}
      </Page>
    </AppShell>
  );
}

function ReportsBody({ role, homeProjectId }: { role: RoleValue; homeProjectId: string | null }) {
  const { t } = useTranslation(['reports', 'common']);
  const { t: tc } = useTranslation('common');
  const api = useApi();
  const { forError } = useErrorText();
  const timeZone = useCompanyTimeZone();
  const download = useDownload();
  const clearDownload = download.clear;

  const available = useMemo(() => reportsFor(role), [role]);
  const companyWide = (COMPANY_WIDE_ROLES as readonly string[]).includes(role);

  // Deep links (checklist 01): `?report=<id>&projectId=&from=&to=` is the screen's state, so a link (a dashboard
  // figure, a bookmark) opens the same report. A report the role may not run opens the first one it may; a scoped
  // role's projectId is never read from the address (D-031: it always names its home project).
  const [params, setParams] = useSearchParams();
  const persisted = usePersistedFilters('reports', PERSISTED);
  const requested = persisted.values.report;
  const id: ReportIdValue = requested !== null && (available as readonly string[]).includes(requested) ? (requested as ReportIdValue) : available[0]!;
  // Company days (D-024): today in the company's zone, not the device's. The default window, when the address names none.
  const [today] = useState(() => dayInZone(new Date(), timeZone));
  const { from: defaultFrom, to: defaultTo } = presetRange('last30', today);
  // `has`, not a truthy read: a day the reader cleared stays cleared rather than snapping back to the default.
  const to = params.has('to') ? params.get('to')! : defaultTo;
  const from = params.has('from') ? params.get('from')! : defaultFrom;
  const chosenProject = companyWide ? (persisted.values.projectId ?? '') : '';

  /** The window is written as one pair, so a preset is one change; a cleared day is kept as `from=`. */
  const setWindow = (range: { from: string; to: string }) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set('from', range.from);
      next.set('to', range.to);
      return next;
    }, { replace: true });
  const clearWindow = () =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('from');
      next.delete('to');
      return next;
    }, { replace: true });
  const writeSort = (state: SortState) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set('sort', state.key);
      next.set('dir', state.dir);
      return next;
    }, { replace: true });
  const [projects, setProjects] = useState<Project[]>([]);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** The file last asked for: only its button is busy while it downloads. */
  const [format, setFormat] = useState<'pdf' | 'xlsx'>('pdf');

  // A scoped role always names its home project and is offered no other choice: the API answers a
  // scoped role's projectless request with 403 by design (D-031). A company-wide report (the audit
  // log, Ruling M3b-R7) never takes a project: no picker, no projectId.
  const wholeCompany = isCompanyWideReport(id);
  const projectId = wholeCompany ? '' : companyWide ? chosenProject : (homeProjectId ?? '');
  const canAsk = companyWide || wholeCompany || projectId !== '';

  useEffect(() => {
    if (!companyWide) return;
    let live = true;
    void (async () => {
      try {
        const list = await api.listProjects();
        if (live) setProjects(list.projects);
      } catch {
        // The report still runs consolidated; the select then offers only that.
      }
    })();
    return () => { live = false; };
  }, [api, companyWide]);

  const period = isPeriodReport(id);
  const query = useMemo<ReportQuery>(
    () => ({ ...(period ? { from, to } : {}), ...(projectId ? { projectId } : {}) }),
    [period, from, to, projectId],
  );
  const valid = useMemo(() => reportQuerySchemaFor(id).safeParse(query).success, [id, query]);
  // Said through the screen's live region: a status element already filled when it is added is not reliably announced.
  const announce = useAnnounce();
  useEffect(() => {
    if (canAsk && !valid) announce(t('reports:invalidFilters'));
  }, [announce, canAsk, valid, t]);

  useEffect(() => {
    // Whatever was on screen belongs to the previous filters.
    setResult(null);
    setError(null);
    clearDownload();
    if (!canAsk || !valid) {
      setLoading(false);
      return;
    }
    let live = true;
    setLoading(true);
    void (async () => {
      try {
        const next = await api.getReport(id, query);
        if (live) setResult(next);
      } catch (failure) {
        if (live) setError(forError(failure));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [api, forError, clearDownload, id, query, canAsk, valid, attempt]);

  // The filters in force: the project (company-wide roles) and a window other than the default 30 days. The report
  // itself is the screen's subject, not a filter.
  const chips: FilterChip[] = [];
  if (companyWide && !wholeCompany && chosenProject !== '') {
    chips.push({
      key: 'project',
      label: t('reports:project'),
      value: projects.find((p) => p.id === chosenProject)?.name ?? chosenProject,
      onRemove: () => persisted.set('projectId', null),
    });
  }
  const periodText = period && (from !== defaultFrom || to !== defaultTo) ? periodChipText(tc, from, to) : null;
  if (periodText !== null) chips.push({ key: 'period', label: t('common:range.label'), value: periodText, onRemove: clearWindow });

  const file = (format: 'pdf' | 'xlsx') => {
    setFormat(format);
    void download.run(() => api.downloadReport(id, format, query));
  };

  return (
    <div className="space-y-6">
      <Card tour="pick">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SelectField id="report-id" label={t('reports:picker')} className="min-h-11" value={id} onChange={(event) => persisted.setMany({ report: event.target.value }, { drop: ['sort', 'dir'] })}>
            {available.map((rid) => <option key={rid} value={rid}>{t(`reports:names.${rid}`)}</option>)}
          </SelectField>
          {companyWide && !wholeCompany && (
            <SelectField id="report-project" label={t('reports:project')} className="min-h-11" value={chosenProject} onChange={(event) => persisted.set('projectId', event.target.value === '' ? null : event.target.value)}>
              <option value="">{t('reports:allProjects')}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </SelectField>
          )}
          {period && (
            <DateRangeFields idPrefix="report" today={today} from={from} to={to} onChange={setWindow} fromLabel={t('reports:from')} toLabel={t('reports:to')} />
          )}
        </div>
      </Card>

      <FilterChips label={t('common:filters.label')} chips={chips} emptyFocusId="report-id" />

      {/* C5 (D-118): why a valuation's value can differ by cents from the movements' values. Once the valuation is
          shown with its own note (the same sentence, printed on its PDF too), the note says it: not twice. */}
      {id === ReportId.STOCK_VALUATION && !(result?.id === ReportId.STOCK_VALUATION && result.notes?.length) && (
        <p className="text-sm text-ink-muted">{t('reports:valuationHelp')}</p>
      )}
      {!canAsk && <p className="text-ink-muted">{t('reports:noHomeProject')}</p>}
      {canAsk && !valid && <p data-testid="reports-invalid-filters" className="text-ink-muted">{t('reports:invalidFilters')}</p>}

      {error && (
        <div className="space-y-2">
          <Alert>{error}</Alert>
          <Button variant="secondary" className="min-h-11" onClick={() => setAttempt((n) => n + 1)}>{t('common:actions.retry')}</Button>
        </div>
      )}

      {loading && <LoadingStatus rows={8} />}

      {result && (
        <Card
          title={result.title}
          className="space-y-4"
          actions={result.provisional && (
            // A whole sentence: on a phone it may take two lines.
            <span data-testid="provisional-badge" className="[&>span]:whitespace-normal">
              <Badge tone="warning">{t('reports:provisional')}</Badge>
            </span>
          )}
        >
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" className="min-h-11" loading={download.busy && format === 'pdf'} disabled={download.busy} onClick={() => file('pdf')}>{t('reports:pdf')}</Button>
            <Button variant="secondary" className="min-h-11" loading={download.busy && format === 'xlsx'} disabled={download.busy} onClick={() => file('xlsx')}>{t('reports:excel')}</Button>
          </div>
          {download.busy && <p role="status" className="text-sm text-ink-muted">{t('reports:downloading')}</p>}
          {download.error && <Alert>{download.error}</Alert>}

          {result.sections?.length ? (
            result.sections.map((section, index, all) => (
              <div key={section.key} className="space-y-2">
                <h3 className="text-base font-semibold text-ink">{section.label}</h3>
                <ReportTable
                  label={`${result.title}: ${section.label}`}
                  result={result}
                  rows={result.rows.filter((r) => r.section === section.key)}
                  withTotals={index === all.length - 1}
                />
              </div>
            ))
          ) : (
            <ReportTable
              label={result.title}
              result={result}
              rows={result.rows}
              withTotals
              sortable={isSortable(result)}
              sort={parseSort(params.get('sort'), params.get('dir'), result.columns.map((c) => c.key))}
              onSort={writeSort}
            />
          )}

          {result.notes?.map((note) => <p key={note} className="text-sm italic text-ink-muted">{note}</p>)}
        </Card>
      )}
    </div>
  );
}

function ReportTable({
  result,
  rows: unsortedRows,
  withTotals,
  label,
  sortable = false,
  sort = null,
  onSort,
}: {
  result: ReportResult;
  rows: ReportResult['rows'];
  withTotals: boolean;
  label: string;
  sortable?: boolean;
  sort?: SortState | null;
  onSort?: (state: SortState) => void;
}) {
  const { t, i18n } = useTranslation(['reports', 'common']);
  const announceSort = useSortAnnouncer();
  const { columns, totals, locale } = result;
  // Sorted before windowing, so the window and `aria-rowindex` follow the order on screen and a sort reaches
  // every row, not the rendered few. Numbers and days sort on the raw value, never the formatted text.
  const rows = useMemo(() => {
    if (!sortable || sort === null) return unsortedRows;
    const kinds = new Map(columns.map((c) => [c.key, c] as const));
    return sortRows(
      unsortedRows,
      sort,
      (row, key) => {
        const column = kinds.get(key)!;
        const kind = sortKindOf(column.kind);
        return { value: kind === 'text' ? cellText(column, row, locale) : row[key], kind };
      },
      locale,
    );
  }, [sortable, sort, unsortedRows, columns, locale]);
  const sortBy = (column: ReportColumn) => {
    const next = nextSort(sort, column.key);
    announceSort(column.label, next.dir);
    onSort?.(next);
  };
  // The totals label follows the report's language, like the column labels the server sent. Only the UI's
  // language is loaded up front (M12), so a report in the other one loads it first.
  const hasLocale = i18n.hasResourceBundle(locale, 'reports');
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (!hasLocale) void ensureLocale(locale).then(() => setLoaded((n) => n + 1), () => undefined);
  }, [hasLocale, locale]);
  const totalLabel = useMemo(() => (hasLocale ? i18n.getFixedT(locale, 'reports')('total') : ''), [i18n, locale, hasLocale]);
  // The money headers carry the company currency (D-190: a translated label, nothing converted), in the report's
  // language like the column labels; the UI's own while that language's chunk is still loading.
  const currency = useCompanyCurrency();
  const currencyLabel = i18n.hasResourceBundle(locale, 'common') ? i18n.getFixedT(locale, 'common')(`currency.${currency}`) : i18n.t(`common:currency.${currency}`);
  // The label goes in the first text column the totals leave empty, as in the PDF and the workbook.
  const labelAt = totals ? columns.findIndex((c) => c.kind === 'text' && totals[c.key] === undefined) : -1;
  // Printing turns windowing off, so the printout has every row (M18, D-176).
  const printing = usePrinting();
  const windowed = rows.length > WINDOW_THRESHOLD && !printing;
  const hasTotalsRow = withTotals && totals !== undefined && totals !== null;
  // Paused, not off, while printing: the reader's scroll position comes back afterwards.
  const win = useWindowedRows(rows.length, ROW_HEIGHT, rows.length > WINDOW_THRESHOLD, printing);
  const shown = windowed ? rows.slice(win.start, win.end) : rows;
  // On a phone each row is a card, so no figure is off to the side (M34). A windowed table keeps its rows, all one height.
  const cards = !windowed;
  const cell = (c: ReportColumn, text: string, label: string | null) => {
    if (!cards) return `${TD} ${align(c)} whitespace-nowrap`;
    const place = text === '' ? STACK_HIDE : c.key === 'name' ? STACK_FULL : c.key === 'code' ? `${STACK_FULL} -mb-3` : '';
    return `${STACK_TD} ${isNumeric(c.kind) ? 'tabular-nums sm:text-end' : 'text-start'} ${place}${label === null ? '' : ` ${STACK_LABEL}`}`;
  };
  const align = (c: ReportColumn) => (isNumeric(c.kind) ? 'text-end tabular-nums' : 'text-start');
  const ltr = (c: ReportColumn) => isNumeric(c.kind) || c.kind === 'date' || c.kind === 'datetime';
  return (
    <>
    {/* The cards have no headers to press, so on a phone the order is chosen here. */}
    {sortable && cards && rows.length > 1 && (
      <div className="mb-3 sm:hidden print:hidden">
        <SelectField
          id="report-sort"
          label={t('common:table.sortBy')}
          value={sort ? `${sort.key}:${sort.dir}` : ''}
          onChange={(event) => {
            const [key, dir] = event.target.value.split(':');
            const column = columns.find((c) => c.key === key);
            if (!column || (dir !== 'asc' && dir !== 'desc')) return;
            announceSort(column.label, dir);
            onSort?.({ key: column.key, dir });
          }}
        >
          {sort === null && <option value="">{t('common:table.unsorted')}</option>}
          {columns.flatMap((c) => (['asc', 'desc'] as const).map((dir) => (
            <option key={`${c.key}:${dir}`} value={`${c.key}:${dir}`}>
              {t('common:table.sortOption', { column: c.label, direction: t(dir === 'asc' ? 'common:table.ascending' : 'common:table.descending') })}
            </option>
          )))}
        </SelectField>
      </div>
    )}
    <TableWrap label={label} sticky className={cards ? '-mx-4 sm:mx-0' : ''} {...win.scroll}>
      {/* Windowed, the table says how many rows it has (header, data, totals) and each row its index (M18, D-176). */}
      <table role="table" className={cards ? `${TABLE} ${STACK_TABLE}` : TABLE} aria-rowcount={windowed ? rows.length + 1 + (hasTotalsRow ? 1 : 0) : undefined}>
        <caption className="sr-only">{sortable ? `${label}. ${t('common:table.sortableHint')}` : label}</caption>
        <thead role="rowgroup" className={cards ? STACK_THEAD_STICKY : THEAD_STICKY}>
          <tr role="row" aria-rowindex={windowed ? 1 : undefined}>{columns.map((c) => {
            const heading = (
              <>
                {c.label}
                {c.kind === 'money' && <>{' '}<bdi className="text-ink-muted">({currencyLabel})</bdi></>}
              </>
            );
            return sortable ? (
              <SortableTh role="columnheader" key={c.key} label={heading} sortKey={c.key} sort={sort} onSort={() => sortBy(c)} align={isNumeric(c.kind) ? 'end' : 'start'} className={isNumeric(c.kind) ? 'tabular-nums' : ''} />
            ) : (
              <th role="columnheader" key={c.key} scope="col" className={`${TH} ${align(c)}`}>{heading}</th>
            );
          })}</tr>
        </thead>
        <tbody role="rowgroup" className={cards ? STACK_TBODY : undefined}>
          {windowed && win.padTop > 0 && <tr aria-hidden="true" data-testid="window-pad-top" style={{ height: win.padTop }}><td colSpan={columns.length} className="p-0" /></tr>}
          {shown.map((row, offset) => {
            const index = win.start + offset;
            // The item cells (code and name) open the item's card (M17-o, audit 11e); a subtotal has no itemId.
            const itemId = row.rowKind !== 'SUBTOTAL' ? row.itemId : null;
            return (
              <tr
                role="row"
                key={index}
                ref={windowed && offset === 0 ? win.measureRef : undefined}
                data-row-kind={row.rowKind ?? undefined}
                aria-rowindex={windowed ? index + 2 : undefined}
                style={windowed ? { height: ROW_HEIGHT } : undefined}
                className={`${cards ? STACK_TR : ''} ${row.rowKind === 'SUBTOTAL' ? 'bg-surface font-bold' : ''}`}
              >
                {columns.map((c) => {
                  const text = cellText(c, row, result.locale);
                  const label = c.key === 'code' || c.key === 'name' ? null : c.label;
                  return (
                    <td role="cell" key={c.key} className={cell(c, text, label)} {...(cards && label !== null ? cellLabel(label) : {})}>
                      {itemId && text !== '' && (c.key === 'code' || c.key === 'name') ? (
                        <Link to={`/items/${itemId}/card`} className="font-semibold underline"><bdi>{text}</bdi></Link>
                      ) : ltr(c) ? (
                        <bdi dir="ltr" /* logical-css-ignore: figures and days are direction-fixed content */>{text}</bdi>
                      ) : (
                        <bdi>{text}</bdi>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {windowed && win.padBottom > 0 && <tr aria-hidden="true" data-testid="window-pad-bottom" style={{ height: win.padBottom }}><td colSpan={columns.length} className="p-0" /></tr>}
          {rows.length === 0 && (
            <tr role="row"><td role="cell" colSpan={columns.length} className={`${TD} py-4 text-center text-ink-muted`}>{t('empty')}</td></tr>
          )}
          {hasTotalsRow && (
            <tr role="row" data-testid="totals-row" aria-rowindex={windowed ? rows.length + 2 : undefined} className={`font-bold ${cards ? `${STACK_TR} border-t-2 border-t-slate-400 sm:border-t-0 sm:[&>td]:border-t-2 sm:[&>td]:border-t-slate-400` : '[&>td]:border-t-2 [&>td]:border-t-slate-400'}`}>
              {columns.map((c, i) => (
                <td
                  role="cell"
                  key={c.key}
                  className={cell(c, i === labelAt ? totalLabel : valueText(c.kind, totals[c.key], locale), i === labelAt ? null : c.label)}
                  {...(cards && i !== labelAt ? cellLabel(c.label) : {})}
                >
                  {i === labelAt ? totalLabel : <bdi dir="ltr" /* logical-css-ignore: figures and days are direction-fixed content */>{valueText(c.kind, totals[c.key], locale)}</bdi>}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </TableWrap>
    </>
  );
}
