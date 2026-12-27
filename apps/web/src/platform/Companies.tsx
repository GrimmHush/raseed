/* Explicit ARIA roles on purpose: display:grid on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  DEFAULT_TIMEZONE,
  dayInZone,
  formatInt,
  PAGE_LIMIT_DEFAULT,
  SubscriptionStatus,
  type LocaleValue,
  type PlatformCompanyPage,
  type PlatformCompanyRow,
  type PlatformUnmatchedEvents,
} from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { isolateValues } from '../components/isolateName';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { PageHeader } from '../components/ui/PageHeader';
import { SelectField } from '../components/ui/SelectField';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD, STACK_TR, TABLE, TH, TH_NUM, cellLabel,
} from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { CompanyStatus, usePlanName } from './CompanyStatus';
import { platformFetch } from './platformClient';
import { usePlatformLoad } from './usePlatformLoad';

/** A trial with this many days left or fewer is about to be lost or won. */
const TRIAL_ENDING_DAYS = 2;

const wantsExport = (c: PlatformCompanyRow) => c.exportRequestedAt !== null && !c.exportUsed;
const trialEnding = (c: PlatformCompanyRow) => c.status === SubscriptionStatus.TRIALING && c.daysLeft !== null && c.daysLeft <= TRIAL_ENDING_DAYS;

/** What the list can be narrowed to: a state, or everyone there is something to do for. */
const FILTERS = {
  all: () => true,
  attention: (c) => c.status === SubscriptionStatus.GRACE || wantsExport(c) || trialEnding(c),
  trial: (c) => c.status === SubscriptionStatus.TRIALING,
  active: (c) => c.status === SubscriptionStatus.ACTIVE,
  overdue: (c) => c.status === SubscriptionStatus.GRACE,
  ended: (c) => c.status === SubscriptionStatus.READ_ONLY || c.status === SubscriptionStatus.CANCELLED,
} satisfies Record<string, (c: PlatformCompanyRow) => boolean>;
type Filter = keyof typeof FILTERS;

/**
 * The companies (with each resolved status), newest first and a page at a time with "Load more" (M15 Task 13, C12,
 * D-129), found by name or narrowed to a state; and, only when there are any, the platform-wide unmatched webhook
 * events (T6-c). The search and the filter look through what is loaded, and say so while there is more.
 */
export function Companies() {
  const { t, i18n } = useTranslation(['platform', 'common']);
  const locale = i18n.language as LocaleValue;
  const companies = useCompanyPages();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const loaded = companies.items ?? [];
  const term = search.trim().toLocaleLowerCase();
  const shown = loaded.filter((c) => FILTERS[filter](c) && c.name.toLocaleLowerCase().includes(term));
  const narrowed = filter !== 'all' || term !== '';

  return (
    <>
      <PageHeader title={t('platform:companies.title')} />
      {companies.error && <Alert>{companies.error}</Alert>}
      {companies.items === null && !companies.error && <LoadingStatus rows={6} />}
      {companies.items && companies.items.length === 0 && <Card><EmptyState title={t('platform:companies.empty')} /></Card>}
      {loaded.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field id="company-search" label={t('platform:companies.search')}>
              <Input type="search" autoComplete="off" value={search} onChange={(event) => setSearch(event.target.value)} />
            </Field>
            <SelectField id="company-filter" label={t('platform:companies.show')} value={filter} onChange={(event) => setFilter(event.target.value as Filter)}>
              {(Object.keys(FILTERS) as Filter[]).map((key) => (
                <option key={key} value={key}>
                  {`${t(`platform:companies.filter.${key}`)} (${formatInt(loaded.filter(FILTERS[key]).length, locale)})`}
                </option>
              ))}
            </SelectField>
          </div>
          {shown.length === 0 ? (
            <Card><EmptyState title={t('platform:companies.noMatch')} /></Card>
          ) : (
            <TableWrap label={t('platform:companies.title')} className="rounded-card bg-card shadow-card">
              <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
                <caption className="sr-only">{t('platform:companies.title')}</caption>
                <thead role="rowgroup" className={STACK_THEAD}>
                  <tr role="row">
                    <th role="columnheader" scope="col" className={TH}>{t('platform:companies.col.name')}</th>
                    <th role="columnheader" scope="col" className={TH}>{t('platform:companies.col.status')}</th>
                    <th role="columnheader" scope="col" className={TH}>{t('platform:companies.col.plan')}</th>
                    <th role="columnheader" scope="col" className={TH}>{t('platform:companies.col.endsAt')}</th>
                    <th role="columnheader" scope="col" className={TH_NUM}>{t('platform:companies.col.open')}</th>
                  </tr>
                </thead>
                <tbody role="rowgroup" className={STACK_TBODY}>
                  {shown.map((c) => <CompanyRow key={c.id} company={c} locale={locale} />)}
                </tbody>
              </table>
            </TableWrap>
          )}
        </>
      )}
      {companies.cursor && (
        <div className="space-y-2">
          {narrowed && <p className="text-sm text-ink-muted">{t('platform:companies.partial', { count: loaded.length, n: formatInt(loaded.length, locale) })}</p>}
          <Button variant="secondary" loading={companies.loadingMore} onClick={companies.loadMore}>
            {t('platform:companies.more')}
          </Button>
        </div>
      )}
      <UnmatchedEvents />
    </>
  );
}

function CompanyRow({ company: c, locale }: { company: PlatformCompanyRow; locale: LocaleValue }) {
  const { t } = useTranslation('platform');
  const planName = usePlanName();
  const day = (iso: string) => dayInZone(iso, DEFAULT_TIMEZONE);
  const ends = c.trialEndsAt ?? c.periodEndsAt;
  // A company whose time is up has no days left to count; "0 days" said nothing its status does not.
  const counting = c.daysLeft !== null && c.daysLeft > 0;
  return (
    <tr role="row" className={STACK_TR}>
      <th role="rowheader" scope="row" className={`${STACK_TD} ${STACK_FULL} text-start font-normal`}>
        <Link to={`/platform/companies/${c.id}`} className="inline-flex min-h-6 items-center font-semibold text-ink hover:text-brand-700 hover:underline coarse:min-h-11"><bdi>{c.name}</bdi></Link>
      </th>
      <td role="cell" className={STACK_TD}>
        <span className="flex flex-wrap gap-1">
          <CompanyStatus status={c.status} />
          {wantsExport(c) && <Badge tone="warning">{t('companies.wantsExport')}</Badge>}
        </span>
        {/* O1 (M17-q): a scheduled cancel, still ACTIVE until its date. */}
        {c.status === SubscriptionStatus.ACTIVE && c.cancelsAt && (
          <span data-testid="cancels-on" className="mt-1 block text-xs text-ink-muted">
            {isolateValues(t, 'platform:companies.cancelsOn', { date: <bdi className="tabular-nums">{day(c.cancelsAt)}</bdi> })}
          </span>
        )}
      </td>
      <td role="cell" className={`${STACK_TD} text-ink-muted`}>{planName(c)}</td>
      <td role="cell" className={`${STACK_TD} tabular-nums ${ends ? STACK_LABEL : STACK_HIDE}`} {...cellLabel(t('companies.col.endsAt'))}>
        {ends && <bdi>{day(ends)}</bdi>}
        {counting && <span className="block text-xs text-ink-muted">{t('companies.daysLeft', { count: c.daysLeft! })}</span>}
      </td>
      <td role="cell" className={`${STACK_TD_NUM} ${c.openInvoiceTotalKes > 0 ? `${STACK_LABEL} font-semibold` : STACK_HIDE}`} {...cellLabel(t('companies.col.open'))}>
        {c.openInvoiceTotalKes > 0 && t('kes', { amount: formatInt(c.openInvoiceTotalKes, locale) })}
      </td>
    </tr>
  );
}

/** Nothing at all while there are none: an empty technical list under every visit was noise. */
function UnmatchedEvents() {
  const { t } = useTranslation('platform');
  const { data, error } = usePlatformLoad<PlatformUnmatchedEvents>('/platform/payment-events/unmatched');
  if (error) return <Alert>{error}</Alert>;
  if (!data || data.events.length === 0) return null;
  return (
    <Card title={t('events.title')}>
      <p className="mb-3 text-sm text-ink-muted">{t('events.hint')}</p>
      <ul className="divide-y divide-slate-200">
        {data.events.map((e) => (
          <li key={`${e.provider}:${e.eventId}`} className="grid gap-x-4 gap-y-0.5 py-3 text-sm sm:grid-cols-[8rem_7rem_1fr]">
            <bdi className="tabular-nums text-ink-muted">{dayInZone(e.receivedAt, DEFAULT_TIMEZONE)}</bdi>
            <bdi className="font-semibold capitalize">{e.provider}</bdi>
            <span className="min-w-0 break-words">
              <span className="block"><bdi>{e.reference ?? t('none')}</bdi></span>
              <span className="block text-xs text-ink-muted"><bdi>{e.eventId}</bdi></span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** `GET /platform/companies` a page at a time: the first on mount, the next appended on `loadMore`. Only the newest request writes. */
function useCompanyPages() {
  const { forError } = useErrorText();
  const [items, setItems] = useState<PlatformCompanyRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (after?: string) => {
    const mine = ++latest.current;
    try {
      const query = `?limit=${PAGE_LIMIT_DEFAULT}${after ? `&cursor=${encodeURIComponent(after)}` : ''}`;
      const page = await platformFetch<PlatformCompanyPage>(`/platform/companies${query}`);
      if (mine !== latest.current) return;
      setItems((current) => (after && current ? [...current, ...page.companies] : page.companies));
      setCursor(page.nextCursor);
      setError(null);
    } catch (failure) {
      if (mine !== latest.current) return;
      setError(forError(failure));
    }
  }, [forError]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = useCallback(() => {
    if (cursor === null) return;
    setLoadingMore(true);
    void load(cursor).finally(() => setLoadingMore(false));
  }, [cursor, load]);

  return { items, cursor, error, loadingMore, loadMore };
}
