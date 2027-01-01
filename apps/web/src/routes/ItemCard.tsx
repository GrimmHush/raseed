import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, CustomFieldEntity, formatInt, formatMoney, formatQty, ProjectStatus, Role, type LocaleValue } from '@raseed/shared';
import { useApi, type CardRow, type ItemCard as ItemCardData, type ItemDetail, type Project } from '../api/queries';
import { useAuth, useCompanyCurrency, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { useCanWrite } from '../auth/useSubscription';
import { AppShell } from '../components/shell/AppShell';
import { CardTable, FIRST_PENDING_ROW_ID } from '../components/CardTable';
import { CustomFieldList, useCustomFieldDefinitions } from '../components/CustomFieldInputs';
import { ItemDetailsList } from '../components/ItemDetailsList';
import { displayName } from '../components/itemName';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { useDownload } from '../components/useDownload';
import { Alert } from '../components/ui/Alert';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { BACK_LINK, PageHeader } from '../components/ui/PageHeader';
import { DateRangeFields, periodChipText } from '../components/ui/DateRangeFields';
import { FilterChips, type FilterChip } from '../components/ui/FilterChips';
import { HelpTip } from '../components/ui/HelpTip';
import { SelectField } from '../components/ui/SelectField';
import { Page } from '../components/ui/Page';
import { useToast } from '../components/ui/LiveAnnouncer';
import { RetryButton } from '../components/ui/RetryButton';

/** What an absent figure reads as, as in the ledger itself. */
const DASH = '—';

/** The stock ledger of one item (section 8.5), at /items/:id/card. Every role may open it; which scope it may ask for depends on the role. */
export function ItemCard() {
  const { t, i18n } = useTranslation(['movements', 'common']);
  const { id } = useParams();
  const api = useApi();
  const { forError } = useErrorText();
  const { session } = useAuth();
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A ref, not state: the body reads it when it mounts, which is after this effect and in whichever render the answers land in.
  const prefetchRef = useRef<CardPrefetch | null>(null);
  // Read when the load starts, not watched: a filter change rewrites the address and must not restart the load.
  const [searchParams] = useSearchParams();
  const searchRef = useRef(searchParams);
  searchRef.current = searchParams;
  // The text changes with the language; a read in flight is not restarted for it (a second ledger request would follow).
  const forErrorRef = useRef(forError);
  forErrorRef.current = forError;
  const signedIn = session !== null;
  const sessionRef = useRef(session);
  sessionRef.current = session;

  useEffect(() => {
    if (!id || !signedIn) return;
    let live = true;
    // The ledger does not depend on the item or on the project list when the scope is known without them (M22 Task 7):
    // it starts with them. The body takes this read over when its own first request is this very scope.
    const scope = initialScope(sessionRef.current, searchRef.current);
    if (scope) {
      const promise = api.itemCard(id, { ...scope, order: 'desc' });
      promise.catch(() => undefined);
      prefetchRef.current = { key: cardKey(id, scope), promise };
    } else {
      prefetchRef.current = null;
    }
    void (async () => {
      try {
        const [found, list] = await Promise.all([api.getItem(id), api.listProjects()]);
        if (!live) return;
        setItem(found);
        setProjects(list.projects);
        setLoadError(null);
      } catch (failure) {
        if (live) setLoadError(forErrorRef.current(failure));
      }
    })();
    return () => { live = false; };
  }, [api, id, attempt, signedIn]);

  // The fetched item counts only while it is the one the route names (as on the item form).
  const current = item && item.id === id ? item : null;
  // The first fetch is in flight: the list says so, and its region is busy (an error ends it too).
  const loading = (current === null || projects === null) && loadError === null;

  return (
    <AppShell>
      <Page width="data" busy={loading}>
        <Link to="/items" className={BACK_LINK}>
          {t('movements:card.back')}
        </Link>
        {/* The item is the subject, so its name is the title; until it is read, what the screen is. */}
        <PageHeader
          title={current ? <bdi>{displayName(current, i18n.language as LocaleValue)}</bdi> : t('movements:card.title')}
          docTitle={current ? displayName(current, i18n.language as LocaleValue) : undefined}
        />
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="secondary" className="min-h-11" onClick={() => { setLoadError(null); setAttempt((n) => n + 1); }}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {/* Keyed on the item, so another item is another card and not this one with stale rows. */}
        {/* The role is known before the scope is chosen: the scope is picked once, from the role, when the body mounts. */}
        {loading && <LoadingStatus />}
        {session && current && projects && <CardBody key={current.id} item={current} projects={projects} prefetch={prefetchRef.current ?? undefined} />}
      </Page>
    </AppShell>
  );
}

/** A ledger read started before the item and the project list answered, and the scope it was asked for. */
type CardPrefetch = { key: string; promise: Promise<ItemCardData> };

type CardScope = { projectId?: string; from?: string; to?: string };

function cardKey(itemId: string, scope: CardScope): string {
  return `${itemId}|${scope.projectId ?? ''}|${scope.from ?? ''}|${scope.to ?? ''}`;
}

/**
 * The scope the card will open on, when it is known without the project list: the address's own, else the role's
 * default (the consolidated card for a company-wide role, the home project for a scoped one, whose list holds that
 * project alone). Null when there is none to ask for (a scoped role with no home project).
 */
function initialScope(session: ReturnType<typeof useAuth>['session'], params: URLSearchParams): CardScope | null {
  if (!session) return null;
  const requested = params.get('projectId');
  const from = params.get('from') || undefined;
  const to = params.get('to') || undefined;
  if (requested) return { projectId: requested, from, to };
  if ((COMPANY_WIDE_ROLES as readonly string[]).includes(session.user.role)) return { from, to };
  const home = session.user.homeProjectId;
  return home ? { projectId: home, from, to } : null;
}

function CardBody({ item, projects, prefetch }: { item: ItemDetail; projects: Project[]; prefetch?: CardPrefetch }) {
  const { t, i18n } = useTranslation('movements');
  const { t: tc } = useTranslation('common');
  const toast = useToast();
  const { session } = useAuth();
  const timeZone = useCompanyTimeZone();
  const currency = useCompanyCurrency();
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;

  // Only a company-wide role may ask for the consolidated card. The API refuses it to anyone else
  // (a site's figure labelled as the company's is a wrong number), so it is not offered either.
  const companyWide = session !== null && (COMPANY_WIDE_ROLES as readonly string[]).includes(session.user.role);
  // Deep links (checklist 01): `?projectId=&from=&to=` is the card's window, so a link opens the same ledger. A project
  // the picker does not offer (another site's, or a stale id) is ignored: the card opens on the role's default scope.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedProject = searchParams.get('projectId');
  const projectId = requestedProject !== null && projects.some((p) => p.id === requestedProject)
    ? requestedProject
    : (companyWide ? '' : (projects[0]?.id ?? ''));
  const from = searchParams.get('from') ?? '';
  const to = searchParams.get('to') ?? '';
  /** A filter change rewrites the address in place; an emptied filter (the consolidated card, no day) leaves it. */
  const setFilter = (key: 'projectId' | 'from' | 'to', value: string) =>
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  const setRange = (range: { from: string; to: string }) =>
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const key of ['from', 'to'] as const) {
        if (range[key]) next.set(key, range[key]);
        else next.delete(key);
      }
      return next;
    }, { replace: true });
  const [data, setData] = useState<ItemCardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [priceNotice, setPriceNotice] = useState<string | null>(null);
  const latest = useRef(0);
  // Taken when the body mounts: a later prefetch (a retry of the page's load) is not this body's to replay.
  const prefetchRef = useRef(prefetch);
  const prefetchUsed = useRef(false);
  const pdf = useDownload();
  const xlsx = useDownload();
  const canWrite = useCanWrite();
  const clearPdf = pdf.clear;
  const clearXlsx = xlsx.clear;

  /**
   * Whether this user may price a row, by the row's own project. The same rule as the entry
   * screen's `canEnterPrices` and the same rule the service enforces (section 4): a STOREKEEPER
   * only where the project says so, every other role always. On the consolidated card each row may
   * answer differently, which is why it is asked per row and not once per screen.
   *
   * A row whose project is missing from the loaded list offers none either (default-hide).
   *
   * An ARCHIVED project offers no price control (H-R5), as `MovementEntry` and the row actions
   * (H-R3) already do: the server refuses PROJECT_ARCHIVED, and a control it must refuse is a
   * defect. The row still reads "Price pending", so the reader sees what is waiting.
   */
  const canEnterPrice = useCallback(
    (cardRow: CardRow) => {
      const rowProject = projects.find((p) => p.id === cardRow.projectId);
      // Default-hide: a row whose project the list does not name cannot be shown to be pricable,
      // and the server would refuse what it cannot place. Archived projects offer no control (H-R5).
      if (!rowProject || rowProject.status === ProjectStatus.ARCHIVED) return false;
      return session?.user.role !== Role.STOREKEEPER || Boolean(rowProject.storekeeperCanEnterPrices);
    },
    [projects, session],
  );

  // The other name too, when the item has both: a bin card carries both languages.
  const shown = displayName(item, locale);
  const otherName = [item.nameEn, item.nameAr].find((n) => n && n !== shown) ?? null;

  // The filters that differ from where the card opens: a project other than the role's default, and any window.
  const defaultProject = companyWide ? '' : (projects[0]?.id ?? '');
  const chips: FilterChip[] = [];
  if (projectId !== defaultProject) {
    chips.push({
      key: 'project',
      label: t('card.project'),
      value: projects.find((p) => p.id === projectId)?.name ?? projectId,
      onRemove: () => setFilter('projectId', ''),
    });
  }
  const periodText = periodChipText(tc, from, to);
  if (periodText !== null) chips.push({ key: 'period', label: tc('range.label'), value: periodText, onRemove: () => setRange({ from: '', to: '' }) });

  const canAsk = companyWide || projectId !== '';
  // Days, as the date inputs hold them: the API resolves them in the company's timezone (D-024).
  const params = { projectId: projectId || undefined, from: from || undefined, to: to || undefined };
  const { projectId: pid, from: pFrom, to: pTo } = params;

  const load = useCallback(async () => {
    const run = ++latest.current;
    // Cleared before asking, not only on failure: another project's balances must not sit under this one's label while it loads.
    setData(null);
    // The error too: a failed request for one project must not leave its alert under the next project's label.
    setError(null);
    if (!canAsk) return;
    try {
      // The read started with the page is used once, when it is this very scope; any other scope reads afresh.
      const scope = { projectId: pid, from: pFrom, to: pTo };
      let request: Promise<ItemCardData>;
      const early = prefetchRef.current;
      if (early && !prefetchUsed.current && early.key === cardKey(item.id, scope)) {
        prefetchUsed.current = true;
        request = early.promise;
      } else {
        request = api.itemCard(item.id, { ...scope, order: 'desc' });
      }
      const next = await request;
      if (run !== latest.current) return;
      setData(next);
      setError(null);
    } catch (failure) {
      if (run !== latest.current) return;
      setError(forError(failure));
    }
  }, [api, forError, item.id, canAsk, pid, pFrom, pTo]);
  useEffect(() => { void load(); }, [load]);
  // A price notice belongs to the scope it was earned in: "price saved" must not sit over another
  // project's or another window's ledger.
  useEffect(() => { setPriceNotice(null); clearPdf(); clearXlsx(); }, [pid, pFrom, pTo, clearPdf, clearXlsx]);

  // Asked for only once a row has custom values; a failed read leaves them out, as on every other screen.
  const movementFields = useCustomFieldDefinitions(data?.rows.some((row) => row.customFields) ? CustomFieldEntity.MOVEMENT : null);

  async function loadMore() {
    if (!data?.nextCursor) return;
    const run = latest.current;
    setLoadingMore(true);
    try {
      const next = await api.itemCard(item.id, { projectId: pid, from: pFrom, to: pTo, order: 'desc', cursor: data.nextCursor });
      if (run !== latest.current) return;
      // Rows are appended; the balance is the first page's, which the server computed over the whole window.
      setData({ ...data, rows: [...data.rows, ...next.rows], nextCursor: next.nextCursor });
    } catch (failure) {
      if (run === latest.current) setError(forError(failure));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* The head of a paper bin card: who the item is, how it is counted, and where its balance stands. */}
      <Card className="space-y-4">
        <div className="flex flex-col items-start">
          <span className="block font-mono text-sm font-semibold text-ink"><bdi>{item.code}</bdi></span>
          {otherName && <span className="block text-md text-ink-muted"><bdi>{otherName}</bdi></span>}
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-md">
          <div>
            <dt className="text-sm text-ink-muted">{t('card.unit')}</dt>
            <dd className="text-ink"><bdi>{item.unit}</bdi></dd>
          </div>
          <div>
            <dt className="text-sm text-ink-muted">{t('card.minQty')}</dt>
            <dd className="text-ink" data-testid="card-min-qty">
              {item.minQty === null ? DASH : (<><span className="tabular-nums">{formatQty(item.minQty, locale)}</span> <bdi>{item.unit}</bdi></>)}
            </dd>
          </div>
        </dl>
        <ItemDetailsList item={item} locale={locale} />
        <CustomFieldList entity={CustomFieldEntity.ITEM} values={item.customFields} />
      </Card>

      {data && (
        <section aria-label={t('card.balance')} className="grid overflow-hidden rounded-card bg-card shadow-card lg:grid-cols-[minmax(0,1.4fr)_minmax(0,2fr)]">
          <div className="bg-brand-700 p-5 text-white sm:p-7">
            <p className="text-sm text-brand-100">{t('card.qtyOnHand')}</p>
            <p className="mt-1 text-5xl font-semibold tracking-tight rtl:tracking-normal">
              <span data-testid="balance-qty" className="tabular-nums">{formatQty(data.balance.qty, locale)}</span>
              <span className="ms-2 text-xl font-normal tracking-normal"><bdi>{item.unit}</bdi></span>
            </p>
          </div>
          {/* One figure a row on a phone: a value in the millions with its currency is wider than half of it. */}
          <div className="grid content-center sm:grid-cols-2 gap-x-6 gap-y-5 p-5 sm:p-7">
            <Figure label={t('card.value')} testId="balance-value" value={formatMoney(data.balance.value, locale)} unit={t(`common:currency.${currency}`)} />
            <Figure
              label={t('card.avgCost')}
              testId="balance-avg"
              value={formatMoney(data.balance.avgCost, locale)}
              tip={<HelpTip tight label={t('card.avgCostHelpLabel')} href="/help/valuation" hrefLabel={t('common:help.learnMore')}>{t('card.avgCostHelp')}</HelpTip>}
            />
            {from && (
              <>
                <Figure label={t('card.openingQty')} testId="opening-qty" value={formatQty(data.openingBalance.qty, locale)} />
                <Figure label={t('card.openingValue')} testId="opening-value" value={formatMoney(data.openingBalance.value, locale)} />
              </>
            )}
          </div>
        </section>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField id="card-project" label={t('card.project')} className="min-h-11" value={projectId} onChange={(event) => setFilter('projectId', event.target.value)}>
          {companyWide && <option value="">{t('card.allProjects')}</option>}
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </SelectField>
        <DateRangeFields idPrefix="card" allowAll from={from} to={to} onChange={setRange} fromLabel={t('card.from')} toLabel={t('card.to')} />
      </div>

      <FilterChips label={tc('filters.label')} chips={chips} emptyFocusId="card-project" />

      {!canAsk && <EmptyState title={t('card.noProject')} />}

      {canAsk && (
        <div className="space-y-2">
          {/* The card's own filters, so the PDF and the workbook are the window on screen (D-033, C28). */}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" className="min-h-11" loading={pdf.busy} disabled={!canWrite} onClick={() => void pdf.run(() => api.downloadItemCardPdf(item.id, { projectId: pid, from: pFrom, to: pTo }))}>
              {t('card.pdf')}
            </Button>
            <Button variant="secondary" className="min-h-11" loading={xlsx.busy} disabled={!canWrite} onClick={() => void xlsx.run(() => api.downloadItemCardXlsx(item.id, { projectId: pid, from: pFrom, to: pTo }))}>
              {t('card.excel')}
            </Button>
          </div>
          <ReadOnlyReason kind="download" />
          {pdf.error && <Alert>{pdf.error}</Alert>}
          {xlsx.error && <Alert>{xlsx.error}</Alert>}
        </div>
      )}

      {error && (
        <div className="space-y-2">
          <Alert>{error}</Alert>
          <RetryButton className="min-h-11" onRetry={() => load()} />
        </div>
      )}

      {/* Outside the loaded card: the re-read it announces clears `data` first, and a notice that
          blinks out while the server answers reads as nothing having happened. */}
      {priceNotice && (
        <p role="status" className="animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">
          {priceNotice}
        </p>
      )}

      {/* The ledger for this scope is in flight. */}
      {canAsk && data === null && error === null && <LoadingStatus />}
      {data && (
        <>
          {data.pricePendingCount > 0 && (
            <div className="space-y-1 animate-settle rounded-control bg-warning-50 px-4 py-3 text-md text-warning-700">
              <p role="status">
                {t('card.provisional', { count: data.pricePendingCount, n: formatInt(data.pricePendingCount, locale) })}
              </p>
              <HelpTip label={t('card.pricePendingHelpLabel')} href="/help/valuation" hrefLabel={t('common:help.learnMore')}>{t('card.pricePendingHelp')}</HelpTip>
              {/* Offered only when such a row is actually loaded. `pricePendingCount` covers the whole
                  window up to `to`, including rows before `from` and rows on pages not yet fetched,
                  so a control that claims to jump to one must first know that one is here. */}
              {data.rows.some((cardRow) => cardRow.pricePending && !cardRow.voided) && (
                <button
                  type="button"
                  className="min-h-11 font-semibold underline underline-offset-2"
                  onClick={() => document.getElementById(FIRST_PENDING_ROW_ID)?.focus()}
                >
                  {t('card.goToPending')}
                </button>
              )}
            </div>
          )}

          {data.rows.length === 0 ? (
            <Card><EmptyState title={t('card.empty')} /></Card>
          ) : (
            <CardTable
              rows={data.rows}
              locale={locale}
              timeZone={timeZone}
              // Only the consolidated card interleaves projects, and only then does the column
              // carry information. A project the list does not name reads as a dash rather than
              // as a raw id: /projects returns archived projects too, so a historical row still
              // resolves, and an unnameable one is the server's business, not the reader's.
              projectName={projectId === '' ? (id) => projects.find((p) => p.id === id)?.name ?? DASH : undefined}
              canEnterPrice={canEnterPrice}
              customFields={movementFields ?? undefined}
              itemId={item.id}
              onVoided={() => { setPriceNotice(null); toast(t('void.done')); void load(); }}
              // The server replayed the ledger from the priced receipt forward, so the card is read
              // again rather than patched: the balance, every later row's value and the pending
              // count all moved (section 13).
              onPriceSettled={(notice) => { setPriceNotice(notice); void load(); }}
            />
          )}

          {data.nextCursor && (
            <Button variant="secondary" className="min-h-11" loading={loadingMore} onClick={() => void loadMore()}>{t('card.loadMore')}</Button>
          )}
        </>
      )}
    </div>
  );
}

/** The testid element holds the figure alone: a spec asserting "90" must not have to strip a unit from "90 bag". */
function Figure({ label, value, testId, unit, tip }: { label: string; value: string; testId: string; unit?: string; tip?: ReactNode }) {
  return (
    <div>
      {/* Top-aligned and wrapping: a closed tip is as tall as the label (see `HelpTip` `tight`); an open one wraps below it. */}
      <div className="flex flex-wrap items-start gap-x-1">
        <p className="text-sm text-ink-muted">{label}</p>
        {tip}
      </div>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-ink rtl:tracking-normal">
        <span data-testid={testId} className="tabular-nums">{value}</span>
        {unit && <span className="ms-1.5 text-md font-normal tracking-normal text-ink-muted"><bdi>{unit}</bdi></span>}
      </p>
    </div>
  );
}
