/* Explicit ARIA roles on purpose: display:block/flex on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { dayInZone, zonedDayBounds } from '@raseed/shared';
import { useApi, type AuditRow } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { useCompanyTimeZone } from '../auth/AuthProvider';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DateRangeFields, periodChipText } from '../components/ui/DateRangeFields';
import { FilterChips, type FilterChip } from '../components/ui/FilterChips';
import { usePersistedFilters } from '../components/usePersistedFilters';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { cellLabel } from '../components/ui/cellLabel';
import {
  STACK_FULL, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_THEAD_STICKY, STACK_TR, TABLE, TH,
} from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { SelectField } from '../components/ui/SelectField';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';

/** A date input's day, as the first instant (or last millisecond) of that day in the company's zone (D-024). */
const dayStart = (day: string, timeZone: string) => zonedDayBounds(day, timeZone).start.toISOString();
const dayEnd = (day: string, timeZone: string) => zonedDayBounds(day, timeZone).end.toISOString();

/**
 * D-109: the actions the filter offers, sign-in events first, then the two-step sign-in events (M14, D-110) a
 * manager looking into "someone has my password" wants beside them, then the export trail (O7, D-130): who took
 * company data out as a file, an invoice download included (C20, D-131). Any other code is still reachable by the API.
 */
const FILTER_ACTIONS = [
  'USER_LOGGED_IN',
  'USER_LOGIN_FAILED',
  'USER_LOGIN_LOCKED',
  'USER_LOGGED_OUT',
  'USER_MFA_FAILED',
  'USER_RECOVERY_CODE_USED',
  'USER_MFA_ENROLLED',
  'USER_MFA_DISABLED',
  'USER_MFA_RESET',
  'USER_RECOVERY_CODES_REGENERATED',
  'REPORT_EXPORTED',
  'ITEM_CARD_EXPORTED',
  'IMPORT_ISSUES_EXPORTED',
  'INVOICE_DOWNLOADED',
] as const;

/** The filters the device remembers per user (M23). The dates are address-only: a stored window would go stale. */
const PERSISTED = ['entity', 'action'] as const;

/** How long the entity box waits after a keystroke before it writes the address (and so asks the server). */
const ENTITY_COMMIT_DELAY_MS = 300;

/**
 * The entity box's own text. Typing never writes the address directly: the router commits a navigation in a
 * transition, and an input driven only by the address can drop characters or move the caret on a slow device or
 * mid-composition (IME). The text is committed after a pause and on blur, one address write each, and is replaced
 * only when the address changes from elsewhere (a chip, Clear filters, a restore), never by the echo of its own write,
 * even one that lands after a newer write (each write is remembered until its echo, or a later one's, is seen).
 * `reset` empties the box for a clear made on this screen: pressing Clear filters blurs the box first, which
 * commits the typed text, and when the two address writes land as one the address never changes, so no echo
 * would empty the box.
 */
function useEntityDraft(entity: string, commit: (value: string) => void) {
  const [draft, setDraft] = useState(entity);
  const committed = useRef(entity);
  /** This box's writes whose echo has not been seen yet, oldest first. */
  const inFlight = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const flush = (value: string) => {
    cancel();
    if (value === committed.current) return;
    committed.current = value;
    inFlight.current.push(value);
    commitRef.current(value);
  };
  useEffect(() => {
    const own = inFlight.current.indexOf(entity);
    if (own !== -1) {
      // An echo of this box's own write (perhaps an older one, late): it and anything older are spent.
      inFlight.current = inFlight.current.slice(own + 1);
      return;
    }
    if (entity === committed.current) return;
    cancel();
    committed.current = entity;
    inFlight.current = [];
    setDraft(entity);
  }, [entity, cancel]);
  // A pause still running when the screen goes is dropped: leaving must not write the address it left.
  useEffect(() => cancel, [cancel]);
  return {
    draft,
    change: (value: string) => {
      setDraft(value);
      cancel();
      timer.current = setTimeout(() => flush(value), ENTITY_COMMIT_DELAY_MS);
    },
    blur: () => flush(draft),
    reset: () => {
      cancel();
      committed.current = '';
      inFlight.current = [];
      setDraft('');
    },
  };
}

const json = (value: unknown) => (value === null || value === undefined ? '' : JSON.stringify(value, null, 2));

/**
 * Management's audit trail (D-023). The time is the company-zone day (D-024), in Western digits, never
 * `toLocaleDateString`. An action code with no label is shown as the code itself, so a newer API never
 * leaves a blank cell.
 */
export function AuditLog() {
  const { t } = useTranslation(['settings', 'common']);
  const { t: tc } = useTranslation('common');
  const api = useApi();
  const { forError } = useErrorText();
  const timeZone = useCompanyTimeZone();
  const persisted = usePersistedFilters('audit', PERSISTED);
  const entity = persisted.values.entity ?? '';
  const action = persisted.values.action ?? '';
  const entityBox = useEntityDraft(entity, (value) => persisted.set('entity', value === '' ? null : value));
  const [params, setParams] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  /** The days are written as one pair, so a preset is one change; an empty day leaves the address. */
  const setRange = (range: { from: string; to: string }) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of [['from', range.from], ['to', range.to]] as const) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    }, { replace: true });
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  // Only the newest request may write state: a slow answer for an old filter must not replace the new list.
  const latest = useRef(0);

  const load = useCallback(async (after?: string) => {
    const mine = ++latest.current;
    try {
      const page = await api.listAuditLogs({
        ...(entity.trim() ? { entity: entity.trim() } : {}),
        ...(action ? { action } : {}),
        ...(from ? { from: dayStart(from, timeZone) } : {}),
        ...(to ? { to: dayEnd(to, timeZone) } : {}),
        ...(after ? { cursor: after } : {}),
      });
      if (mine !== latest.current) return;
      setRows((current) => (after && current ? [...current, ...page.rows] : page.rows));
      setCursor(page.nextCursor);
      setError(null);
    } catch (failure) {
      if (mine !== latest.current) return;
      setError(forError(failure));
    }
  }, [api, forError, entity, action, from, to, timeZone]);

  useEffect(() => {
    setRows(null);
    setCursor(null);
    void load();
  }, [load]);

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const td = `${STACK_TD} align-top`;
  const labelled = `${td} ${STACK_LABEL}`;
  const filtered = entity.trim() !== '' || action !== '' || from !== '' || to !== '';
  const clearFilters = () => {
    entityBox.reset();
    persisted.setMany({ entity: null, action: null }, { drop: ['from', 'to'] });
  };

  // The filters in force, each removable.
  const chips: FilterChip[] = [];
  if (entity.trim() !== '') {
    chips.push({ key: 'entity', label: t('settings:audit.filter.entity'), value: entity.trim(), onRemove: () => { entityBox.reset(); persisted.set('entity', null); } });
  }
  if (action !== '') {
    chips.push({
      key: 'action',
      label: t('settings:audit.filter.action'),
      value: t(`settings:audit.actions.${action}`, { defaultValue: action }),
      onRemove: () => persisted.set('action', null),
    });
  }
  const periodText = periodChipText(tc, from, to);
  if (periodText !== null) chips.push({ key: 'period', label: tc('range.label'), value: periodText, onRemove: () => setRange({ from: '', to: '' }) });

  return (
    <AppShell>
      <Page width="data">
        <PageHeader title={t('settings:audit.title')} />

        <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field id="audit-entity" label={t('settings:audit.filter.entity')}>
            <Input value={entityBox.draft} onChange={(event) => entityBox.change(event.target.value)} onBlur={entityBox.blur} className="min-h-11" />
          </Field>
          <SelectField id="audit-action" label={t('settings:audit.filter.action')} value={action} onChange={(event) => persisted.set('action', event.target.value === '' ? null : event.target.value)} className="min-h-11">
            <option value="">{t('settings:audit.filter.allActions')}</option>
            {FILTER_ACTIONS.map((code) => (
              <option key={code} value={code}>{t(`settings:audit.actions.${code}`)}</option>
            ))}
          </SelectField>
          <DateRangeFields idPrefix="audit" allowAll from={from} to={to} onChange={setRange} fromLabel={t('settings:audit.filter.from')} toLabel={t('settings:audit.filter.to')} />
        </Card>

        <FilterChips label={tc('filters.label')} chips={chips} emptyFocusId="audit-entity" onClearAll={clearFilters} />

        {error && (
          <div className="space-y-2">
            <Alert>{error}</Alert>
            <RetryButton className="min-h-11" onRetry={() => load()} />
          </div>
        )}
        {rows && rows.length === 0 && !error && (
          <Card>
            <EmptyState
              title={t('settings:audit.empty')}
              body={t(filtered ? 'settings:audit.emptyFiltered' : 'settings:audit.emptyAll')}
              action={filtered && (
                <Button variant="ghost" className="min-h-11" onClick={clearFilters}>
                  {t('settings:audit.clearFilters')}
                </Button>
              )}
            />
          </Card>
        )}
        {rows && rows.length > 0 && (
          <TableWrap label={t('settings:audit.title')} sticky className="rounded-card border border-slate-200 bg-white shadow-card">
            <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
              <caption className="sr-only">{t('settings:audit.title')}</caption>
              <thead role="rowgroup" className={STACK_THEAD_STICKY}>
                <tr role="row">
                  <th role="columnheader" scope="col" className={TH}>{t('settings:audit.col.time')}</th>
                  <th role="columnheader" scope="col" className={TH}>{t('settings:audit.col.actor')}</th>
                  <th role="columnheader" scope="col" className={TH}>{t('settings:audit.col.action')}</th>
                  <th role="columnheader" scope="col" className={TH}>{t('settings:audit.col.entity')}</th>
                  <th role="columnheader" scope="col" className={TH}>{t('settings:audit.col.details')}</th>
                </tr>
              </thead>
              <tbody role="rowgroup" className={STACK_TBODY}>
                {rows.map((row) => {
                  const expanded = open.has(row.id);
                  return (
                    <Fragment key={row.id}>
                      <tr role="row" className={STACK_TR}>
                        <td role="cell" className={labelled} {...cellLabel(t('settings:audit.col.time'), t)}><bdi>{dayInZone(row.at, timeZone)}</bdi></td>
                        <td role="cell" className={labelled} {...cellLabel(t('settings:audit.col.actor'), t)}>{row.actor ? <bdi>{row.actor.name}</bdi> : t(byPlatformAdmin(row.after) ? 'settings:audit.platformAdmin' : 'settings:audit.system')}</td>
                        <td role="cell" className={labelled} {...cellLabel(t('settings:audit.col.action'), t)}>{t(`settings:audit.actions.${row.action}`, { defaultValue: row.action })}</td>
                        <td role="cell" className={labelled} {...cellLabel(t('settings:audit.col.entity'), t)}><bdi>{row.entity}</bdi></td>
                        <td role="cell" className={`${td} ${STACK_FULL}`}>
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() => toggle(row.id)}
                            className="min-h-11 text-sm font-semibold text-brand-700 hover:underline"
                          >
                            {expanded ? t('settings:audit.hide') : t('settings:audit.show')}
                          </button>
                        </td>
                      </tr>
                      {expanded && (
                        <tr role="row" className="block sm:table-row">
                          <td role="cell" colSpan={5} className="block bg-slate-50 px-4 py-3 sm:table-cell sm:px-3">
                            <Origin row={row} />
                            <div className="grid gap-3 sm:grid-cols-2">
                              {(['before', 'after'] as const).map((side) => (
                                <div key={side}>
                                  <p className="text-xs font-semibold text-ink-muted">{t(`settings:audit.${side}`)}</p>
                                  <pre
                                    dir="ltr" // logical-css-ignore: JSON is direction-fixed content
                                    className="mt-1 overflow-x-auto whitespace-pre-wrap break-words text-start text-xs text-ink"
                                  >
                                    {json(row[side]) || t('settings:audit.none')}
                                  </pre>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        {cursor && (
          <Button
            variant="ghost"
            className="min-h-11"
            loading={more}
            onClick={() => { setMore(true); void load(cursor).finally(() => setMore(false)); }}
          >
            {t('settings:audit.more')}
          </Button>
        )}
      </Page>
    </AppShell>
  );
}

/** M7: a row with no company user was the platform admin's when its `after` names one (D-053), else the system's. */
function byPlatformAdmin(after: unknown): boolean {
  return typeof after === 'object' && after !== null && typeof (after as Record<string, unknown>).platformAdminId === 'string';
}

/** The device label the API put in a sign-in row's `after` (D-109), when there is one. */
function deviceOf(after: unknown): string | null {
  if (typeof after !== 'object' || after === null) return null;
  const device = (after as Record<string, unknown>).device;
  return typeof device === 'string' && device !== '' ? device : null;
}

/**
 * D-109 (O2): where an entry came from, the IP, device label and device id, for MANAGEMENT (the only role that reads
 * this screen, D-023). Rows recorded without either show nothing.
 */
function Origin({ row }: { row: AuditRow }) {
  const { t } = useTranslation('settings');
  const device = deviceOf(row.after);
  if (!row.ip && !device && !row.deviceId) return null;
  return (
    <dl data-testid={`audit-origin-${row.id}`} className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-xs">
      {row.ip && (
        <div className="flex gap-1">
          <dt className="font-semibold text-ink-muted">{t('audit.origin.ip')}</dt>
          <dd><bdi>{row.ip}</bdi></dd>
        </div>
      )}
      {(device || row.deviceId) && (
        <div className="flex gap-1">
          <dt className="font-semibold text-ink-muted">{t('audit.origin.device')}</dt>
          <dd>
            {device && <bdi>{device}</bdi>}
            {device && row.deviceId && ' · '}
            {row.deviceId && <bdi>{row.deviceId}</bdi>}
          </dd>
        </div>
      )}
    </dl>
  );
}
