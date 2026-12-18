/* Explicit ARIA roles on purpose: display:block/flex on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dayInZone, zonedDayBounds } from '@raseed/shared';
import { useApi, type AuditRow } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { useCompanyTimeZone } from '../auth/AuthProvider';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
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

const json = (value: unknown) => (value === null || value === undefined ? '' : JSON.stringify(value, null, 2));

/**
 * Management's audit trail (D-023). The time is the company-zone day (D-024), in Western digits, never
 * `toLocaleDateString`. An action code with no label is shown as the code itself, so a newer API never
 * leaves a blank cell.
 */
export function AuditLog() {
  const { t } = useTranslation(['settings', 'common']);
  const api = useApi();
  const { forError } = useErrorText();
  const timeZone = useCompanyTimeZone();
  const [entity, setEntity] = useState('');
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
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

  return (
    <AppShell>
      <Page width="data">
        <PageHeader title={t('settings:audit.title')} />

        <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field id="audit-entity" label={t('settings:audit.filter.entity')}>
            <Input value={entity} onChange={(event) => setEntity(event.target.value)} className="min-h-11" />
          </Field>
          <SelectField id="audit-action" label={t('settings:audit.filter.action')} value={action} onChange={(event) => setAction(event.target.value)} className="min-h-11">
            <option value="">{t('settings:audit.filter.allActions')}</option>
            {FILTER_ACTIONS.map((code) => (
              <option key={code} value={code}>{t(`settings:audit.actions.${code}`)}</option>
            ))}
          </SelectField>
          <Field id="audit-from" label={t('settings:audit.filter.from')}>
            <Input type="date" ltr value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} className="min-h-11" />
          </Field>
          <Field id="audit-to" label={t('settings:audit.filter.to')}>
            <Input type="date" ltr value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} className="min-h-11" />
          </Field>
        </Card>

        {error && (
          <div className="space-y-2">
            <Alert>{error}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {rows && rows.length === 0 && !error && (
          <Card>
            <EmptyState
              title={t('settings:audit.empty')}
              body={t(filtered ? 'settings:audit.emptyFiltered' : 'settings:audit.emptyAll')}
              action={filtered && (
                <Button variant="ghost" className="min-h-11" onClick={() => { setEntity(''); setAction(''); setFrom(''); setTo(''); }}>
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
