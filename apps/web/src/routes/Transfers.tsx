import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, dayInZone, Role, TransferStatus, type TransferStatusValue } from '@raseed/shared';
import { useApi, type Project, type TransferListItem, type TransferPage } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { TransferStatusBadge } from '../components/TransferStatusBadge';
import { Alert } from '../components/ui/Alert';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { FilterChips, type FilterChip } from '../components/ui/FilterChips';
import { usePersistedFilters } from '../components/usePersistedFilters';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { HelpTip } from '../components/ui/HelpTip';
import { SelectField } from '../components/ui/SelectField';
import { useCacheRead } from '../offline/cache';
import type { CachedReference } from '../offline/reference';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';

type Tab = 'all' | 'incoming' | 'outgoing';

/** The filters the address carries and the device remembers per user (M23): direction, status and project. */
const PERSISTED = ['tab', 'status', 'projectId'] as const;

/** Wraps a user-supplied name so it cannot reorder the punctuation of an Arabic sentence. */
const isolate = (name: string) => `⁨${name}⁩`;

/**
 * The status filter as the address spells it (`?status=`), so a link opens the list on it: the dashboard's in-transit
 * figure links to `?status=IN_TRANSIT`. IN_TRANSIT is the address's name for DISPATCHED (what "In transit" means, and
 * what the in-transit value sums); the other statuses keep their own names. Anything else is ignored.
 */
const URL_STATUS: Record<string, TransferStatusValue> = {
  IN_TRANSIT: TransferStatus.DISPATCHED,
  RECEIVED: TransferStatus.RECEIVED,
  PARTIALLY_RECEIVED: TransferStatus.PARTIALLY_RECEIVED,
  CANCELLED: TransferStatus.CANCELLED,
};

/** The cached incoming transfers (D-045) as list rows, newest first. */
function cachedIncoming(reference: CachedReference, projectId: string, status?: TransferStatusValue): TransferPage {
  const items = reference.data.incomingTransfers
    .filter((t) => (!projectId || t.to.id === projectId) && (!status || t.status === status))
    .map((t): TransferListItem => ({
      id: t.id, status: t.status, from: t.from, to: t.to, occurredAt: t.occurredAt, receivedAt: t.receivedAt,
      lineCount: t.lines.length, hasDiscrepancy: t.hasDiscrepancy, discrepancyValue: t.discrepancyValue,
    }))
    .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1 : 0));
  return { items, nextCursor: null };
}

/**
 * Transfers in and out. A scoped role sees only the two tabs relative to its home project (the API scopes the
 * list); a company-wide role also gets All and a project filter, which is what a direction is relative to.
 *
 * Offline (D-046, fix round 1): in offline mode the page lists the cached incoming transfers (those waiting to be
 * received), each linking to its detail, where a receipt can be queued. Online, a list read that fails with NETWORK
 * falls back to them on the All and Incoming tabs; the cache holds no outgoing transfers.
 */
export function Transfers() {
  const { t } = useTranslation(['transfers', 'common', 'offline']);
  const { t: tc } = useTranslation('common');
  const api = useApi();
  const { session } = useAuth();
  const timeZone = useCompanyTimeZone();
  const { forError } = useErrorText();
  const { read, offline } = useCacheRead();
  const role = session?.user.role;
  const companyWide = role !== undefined && (COMPANY_WIDE_ROLES as readonly string[]).includes(role);
  const canDispatch = role === Role.STOREKEEPER || role === Role.STORES_MANAGER;

  // Offline there is one list and no filters: nothing is restored from the device or written to it.
  const persisted = usePersistedFilters('transfers', PERSISTED, { enabled: !offline });
  // An unknown or unavailable direction falls back to the role's default, which is known only once the session is.
  // The installed app's "Incoming transfers" shortcut opens /transfers?tab=incoming (M13).
  const requestedTab = persisted.values.tab;
  const tab: Tab = requestedTab === 'incoming' || requestedTab === 'outgoing' || (requestedTab === 'all' && companyWide)
    ? requestedTab
    : companyWide ? 'all' : 'incoming';
  const statusParam = persisted.values.status ?? '';
  // Offline there is one list and no filters, so the address's status does not apply.
  // Own keys only: a token named like an Object.prototype member (constructor) is unknown too.
  const status = offline || !Object.prototype.hasOwnProperty.call(URL_STATUS, statusParam) ? undefined : URL_STATUS[statusParam];
  const projectId = companyWide && !offline ? (persisted.values.projectId ?? '') : '';
  const [projects, setProjects] = useState<Project[]>([]);
  const [rows, setRows] = useState<TransferListItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (!companyWide || offline) return;
    api.listProjects().then((r) => setProjects(r.projects), () => undefined);
  }, [api, companyWide, offline]);

  const direction = tab === 'all' ? undefined : tab;
  // Latest wins: an answer for a direction the reader has left (or an older request) must not replace the list.
  const latest = useRef(0);
  const load = useCallback(async (after?: string) => {
    const ticket = ++latest.current;
    try {
      const page = await read(
        () => api.listTransfers({
          ...(direction ? { direction } : {}),
          ...(status ? { status } : {}),
          ...(projectId ? { projectId } : {}),
          ...(after ? { cursor: after } : {}),
        }),
        // The cache holds no outgoing transfers, and has no next page to append.
        (reference) => (!after && (offline || direction !== 'outgoing') ? cachedIncoming(reference, offline ? '' : projectId, status) : null),
      );
      if (ticket !== latest.current) return;
      setRows((current) => (after && current ? [...current, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setError(null);
    } catch (failure) {
      if (ticket !== latest.current) return;
      setError(forError(failure));
    }
  }, [api, forError, direction, status, projectId, read, offline]);

  useEffect(() => {
    // The default tab depends on the role, so nothing is asked for before the session is known.
    if (role === undefined) return;
    setRows(null);
    void load();
  }, [load, role]);

  // Offline there is one list, the cached incoming transfers: no tabs, no project filter.
  const tabs: Tab[] = offline ? [] : companyWide ? ['all', 'incoming', 'outgoing'] : ['incoming', 'outgoing'];
  // The first fetch is in flight: the list says so, and its region is busy (an error ends it too).
  const loading = rows === null && error === null;

  // The filters in force; the direction is the segmented control above, not a chip.
  const chips: FilterChip[] = [];
  if (status) {
    chips.push({ key: 'status', label: t('transfers:filter.status'), value: t(`transfers:status.${status}`), onRemove: () => persisted.set('status', null) });
  }
  if (projectId !== '') {
    chips.push({
      key: 'project',
      label: t('transfers:filter.project'),
      value: projects.find((p) => p.id === projectId)?.name ?? projectId,
      onRemove: () => persisted.set('projectId', null),
    });
  }

  return (
    <AppShell>
      <Page width="reading" busy={loading}>
        <PageHeader
          title={offline ? t('offline:transfers.title') : t('transfers:title')}
          actions={canDispatch && !offline && (
            <Link to="/transfers/new" className="inline-flex min-h-11 items-center rounded-control bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
              {t('transfers:newTransfer')}
            </Link>
          )}
        />

        <div>
          <HelpTip label={t('transfers:inTransitHelpLabel')} href="/help/transfers" hrefLabel={t('common:help.learnMore')}>{t('transfers:inTransitHelp')}</HelpTip>
        </div>
        {offline && <p className="text-sm text-ink-muted">{t('offline:transfers.offlineNote')}</p>}
        {tabs.length > 0 && (
          <SegmentedControl
            name="transfer-direction"
            label={t('transfers:tabs.label')}
            labelHidden
            value={tab}
            onChange={(value) => persisted.set('tab', value)}
            options={tabs.map((option) => ({ value: option, label: t(`transfers:tabs.${option}`) }))}
          />
        )}

        {!offline && (
          <div data-testid="transfer-filters" className="grid gap-4 sm:grid-cols-2">
            <SelectField
              id="transfer-status"
              label={t('transfers:filter.status')}
              className="min-h-11"
              value={status ? statusParam : ''}
              onChange={(event) => persisted.set('status', event.target.value === '' ? null : event.target.value)}
            >
              <option value="">{t('transfers:filter.allStatuses')}</option>
              {Object.entries(URL_STATUS).map(([token, value]) => <option key={token} value={token}>{t(`transfers:status.${value}`)}</option>)}
            </SelectField>

            {companyWide && (
              <SelectField id="transfer-project" label={t('transfers:filter.project')} className="min-h-11" value={projectId} onChange={(event) => persisted.set('projectId', event.target.value === '' ? null : event.target.value)}>
                <option value="">{t('transfers:filter.allProjects')}</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </SelectField>
            )}
          </div>
        )}

        {!offline && (
          <FilterChips label={tc('filters.label')} chips={chips} emptyFocusId="transfer-status" onClearAll={() => persisted.setMany({ status: null, projectId: null })} />
        )}

        {error && (
          <div className="space-y-2">
            <Alert>{error}</Alert>
            <RetryButton className="min-h-11" onRetry={() => load()} />
          </div>
        )}
        {loading && <LoadingStatus />}
        {rows && rows.length === 0 && !error && (
          <Card>
            {offline ? <EmptyState title={t('offline:transfers.empty')} /> : (
              <EmptyState
                title={t('transfers:list.empty')}
                body={t(canDispatch ? 'transfers:list.emptyNext' : 'transfers:list.emptyView')}
                action={canDispatch && (
                  <Link to="/transfers/new" className="inline-flex min-h-11 items-center rounded-control bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
                    {t('transfers:newTransfer')}
                  </Link>
                )}
              />
            )}
          </Card>
        )}
        {rows && rows.length > 0 && (
          <ul className="divide-y divide-slate-200 rounded-card border border-slate-200 bg-white shadow-card">
            {rows.map((row) => (
              <li key={row.id}>
                <Link to={`/transfers/${row.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-3 hover:bg-surface">
                  <span className="min-w-0 space-y-0.5">
                    <span className="block font-semibold text-ink">
                      {t('transfers:list.route', { from: isolate(row.from.name), to: isolate(row.to.name) })}
                    </span>
                    <span className="block text-xs text-ink-muted">
                      <bdi>{dayInZone(row.occurredAt, timeZone)}</bdi> · {t('transfers:list.lines', { count: row.lineCount })}
                    </span>
                  </span>
                  <TransferStatusBadge status={row.status} discrepancyValue={row.hasDiscrepancy ? row.discrepancyValue : undefined} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {cursor && (
          <Button
            variant="ghost"
            className="min-h-11"
            loading={more}
            onClick={() => { setMore(true); void load(cursor).finally(() => setMore(false)); }}
          >
            {t('transfers:list.more')}
          </Button>
        )}
      </Page>
    </AppShell>
  );
}
