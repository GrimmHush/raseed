/* The item table sets explicit ARIA roles on purpose: display:block/flex on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertType, COMPANY_WIDE_ROLES, formatQty, Role, type LocaleValue, type RoleValue } from '@raseed/shared';
import { useApi, type AlertRow, type ItemPage } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { useHomeProjectName } from '../components/shell/HomeProject';
import { CategoryPanel } from '../components/CategoryPanel';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { WriteLink } from '../components/WriteLink';
import { displayName } from '../components/itemName';
import { Alert } from '../components/ui/Alert';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { Page } from '../components/ui/Page';
import { STACK_TABLE, STACK_TBODY, STACK_TD, STACK_THEAD, TABLE, TABLE_WRAP, TH, TH_NUM } from '../components/ui/table';
import { RetryButton } from '../components/ui/RetryButton';

const SEARCH_DELAY_MS = 300;

/** What the list knows about stock: quantity by item id, and in how many projects each item is below its minimum. */
interface StockView {
  qtyById: Map<string, string>;
  lowByItemId: Map<string, number>;
}
const DASH = '\u2014';

/** Every role may read the catalog (the movement picker needs it); only a stores manager sees the controls that change it. */
export function Catalog() {
  const { t, i18n } = useTranslation(['catalog', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;

  const [text, setText] = useState('');
  // The term the list was last asked for: `text` settles into it after a pause, so typing does not search per keystroke.
  const [term, setTerm] = useState('');
  const [page, setPage] = useState<ItemPage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Which request may still write to state: a slow answer to "ce" must not replace the answer to "cement".
  const latest = useRef(0);
  // Stock and alerts load once per visit, beside the list (never before it). null while loading; 'failed' when either read failed.
  const [stock, setStock] = useState<StockView | 'failed' | null>(null);
  const homeProject = useHomeProjectName();

  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const signedIn = session !== null;
  // D-031: only a company-wide role may ask for every project at once; the others must name their own, or are refused.
  const role = session?.user.role as RoleValue | undefined;
  const scope = role && !(COMPANY_WIDE_ROLES as readonly RoleValue[]).includes(role) ? (session?.user.homeProjectId ?? undefined) : undefined;
  const load = useCallback(async () => {
    const run = ++latest.current;
    try {
      const next = await api.listItems({ q: term });
      if (run !== latest.current) return;
      setPage(next);
      setLoadError(null);
    } catch (error) {
      if (run === latest.current) setLoadError(forError(error));
    }
  }, [api, forError, term]);
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  useEffect(() => {
    if (!signedIn) return undefined;
    let current = true;
    // A failed alerts read only means no Low marks; a failed report is what hides the quantities.
    Promise.all([api.stockQuantities(scope), api.listAlerts().catch(() => ({ alerts: [] as AlertRow[] }))]).then(
      ([report, alerts]) => {
        if (!current) return;
        // STOCK_ON_HAND rows carry no rowKind (only the grouped reports set it): every row with an itemId is an item
        // row, one per item (the scoped view is one project; the consolidated one folds projects, road-only items at 0).
        const qtyById = new Map<string, string>();
        for (const row of report.rows) {
          if (row.rowKind === 'SUBTOTAL' || !row.itemId || row.qty == null || qtyById.has(row.itemId)) continue;
          qtyById.set(row.itemId, row.qty);
        }
        const projectsByItem = new Map<string, Set<string>>();
        for (const alert of alerts.alerts) {
          if (alert.type !== AlertType.MIN_QTY || !alert.itemId) continue;
          const projects = projectsByItem.get(alert.itemId) ?? new Set<string>();
          projects.add(alert.projectId ?? '');
          projectsByItem.set(alert.itemId, projects);
        }
        setStock({ qtyById, lowByItemId: new Map([...projectsByItem].map(([id, projects]) => [id, projects.size])) });
      },
      () => { if (current) setStock('failed'); },
    );
    return () => { current = false; };
  }, [signedIn, api, scope]);

  async function loadMore() {
    if (!page?.nextCursor) return;
    const run = latest.current;
    setLoadingMore(true);
    try {
      const next = await api.listItems({ q: term, cursor: page.nextCursor });
      if (run !== latest.current) return;
      setPage({ items: [...page.items, ...next.items], nextCursor: next.nextCursor });
    } catch (error) {
      if (run === latest.current) setLoadError(forError(error));
    } finally {
      setLoadingMore(false);
    }
  }

  if (!session) return null;
  const canEdit = session.user.role === Role.STORES_MANAGER;
  // The first fetch is in flight: the list says so, and its region is busy (an error ends it too).
  const loading = page === null && loadError === null;
  const companyWide = (COMPANY_WIDE_ROLES as readonly string[]).includes(session.user.role as RoleValue);
  const onHandHeader = companyWide
    ? t('catalog:onHand.all')
    : homeProject ? t('catalog:onHand.project', { project: homeProject }) : t('catalog:onHand.own');

  return (
    <AppShell>
      <Page width="data" busy={loading}>
        <PageHeader
          title={t('catalog:title')}
          actions={canEdit && (
            <WriteLink to="/items/new" className="flex min-h-11 items-center rounded-control bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
              {t('catalog:add')}
            </WriteLink>
          )}
        />
        {canEdit && <ReadOnlyReason />}

        <div className="max-w-md">
          <Field id="item-search" label={t('catalog:searchLabel')} hint={t('catalog:searchHint')}>
            <Input type="search" value={text} onChange={(event) => setText(event.target.value)} />
          </Field>
        </div>

        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton onRetry={() => load()} />
          </div>
        )}

        {stock === 'failed' && <p className="text-sm text-ink-muted">{t('catalog:stockUnavailable')}</p>}

        {loading && <LoadingStatus />}
        {page && (page.items.length === 0 ? (
          <Card>
            {term ? (
              <EmptyState title={t('catalog:noResults')} body={t('catalog:noResultsNext')} />
            ) : (
              <EmptyState
                title={t('catalog:empty')}
                body={t(canEdit ? 'catalog:emptyNext' : 'catalog:emptyAsk')}
                action={canEdit && (
                  <WriteLink to="/items/new" className="flex min-h-11 items-center rounded-control bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
                    {t('catalog:add')}
                  </WriteLink>
                )}
              />
            )}
          </Card>
        ) : (
          <div className={`${TABLE_WRAP} rounded-card border border-slate-200 bg-white shadow-card`}>
            {/* One table at every width: from sm up it is a grid, below sm each row stacks (code and name, quantity, actions). */}
            <table role="table" aria-label={t('catalog:listLabel')} className={`${TABLE} ${STACK_TABLE}`}>
              <thead role="rowgroup" className={STACK_THEAD}>
                <tr role="row">
                  <th role="columnheader" scope="col" className={TH}>{t('catalog:columns.code')}</th>
                  <th role="columnheader" scope="col" className={TH}>{t('catalog:columns.name')}</th>
                  <th role="columnheader" scope="col" className={TH}>{t('catalog:columns.unit')}</th>
                  <th role="columnheader" scope="col" className={TH_NUM}>{onHandHeader}</th>
                  <th role="columnheader" scope="col" className={TH}><span className="sr-only">{t('catalog:columns.actions')}</span></th>
                </tr>
              </thead>
              <tbody role="rowgroup" className={STACK_TBODY}>
                {page.items.map((item) => {
                  const qty = stock && stock !== 'failed' ? (stock.qtyById.get(item.id) ?? '0') : null;
                  const lowIn = stock && stock !== 'failed' ? (stock.lowByItemId.get(item.id) ?? 0) : 0;
                  return (
                    <tr role="row" key={item.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 p-4 sm:table-row sm:p-0">
                      <td role="cell" className={`${STACK_TD} basis-full sm:basis-auto`}>
                        <bdi className="block font-mono text-sm font-semibold text-ink">{item.code}</bdi>
                      </td>
                      <td role="cell" className={`${STACK_TD} min-w-0 basis-full sm:basis-auto`}>
                        <bdi className="block truncate text-ink-muted">{displayName(item, locale)}</bdi>
                      </td>
                      <td role="cell" className={`${STACK_TD} hidden text-ink-muted sm:table-cell`}><bdi>{item.unit}</bdi></td>
                      <td role="cell" className={`${STACK_TD} ms-auto tabular-nums sm:ms-0 sm:text-end`}>
                        {qty === null ? (
                          <>
                            <span aria-hidden="true">{DASH}</span>
                            <span className="sr-only">{t('catalog:notAvailable')}</span>
                          </>
                        ) : (
                          <bdi>{formatQty(qty, locale)}<span className="sm:hidden">{'\u00A0'}{item.unit}</span></bdi>
                        )}
                        {lowIn > 0 && (
                          <span className="ms-2">
                            <Badge tone="danger">
                              {t('catalog:low')}
                              {companyWide && <span className="sr-only">{`: ${t('catalog:lowIn', { count: lowIn })}`}</span>}
                            </Badge>
                          </span>
                        )}
                      </td>
                      <td role="cell" className={`${STACK_TD} basis-full sm:basis-auto`}>
                        <div className="flex items-center gap-3 sm:justify-end">
                          {!item.active && (
                            <Badge tone="neutral">{t('catalog:inactive')}</Badge>
                          )}
                          <Link
                            to={`/items/${item.id}/card`}
                            aria-label={t('catalog:cardLabel', { code: item.code })}
                            className="flex min-h-11 items-center px-2 text-sm font-semibold text-brand-700 hover:underline"
                          >
                            {t('catalog:card')}
                          </Link>
                          {canEdit && (
                            <WriteLink
                              to={`/items/${item.id}/edit`}
                              aria-label={t('catalog:editLabel', { code: item.code })}
                              className="flex min-h-11 items-center px-2 text-sm font-semibold text-brand-700 hover:underline"
                            >
                              {t('catalog:edit')}
                            </WriteLink>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}

        {page?.nextCursor && (
          <Button variant="ghost" loading={loadingMore} onClick={() => void loadMore()}>{t('catalog:loadMore')}</Button>
        )}

        <CategoryPanel />
      </Page>
    </AppShell>
  );
}
