import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AlertType, COMPANY_WIDE_ROLES, formatQty, ReportId, Role, type LocaleValue, type RoleValue } from '@raseed/shared';
import { useApi, type ItemPage } from '../api/queries';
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

const SEARCH_DELAY_MS = 300;

/** What the list knows about stock: quantity by item code, and in how many projects each item is below its minimum. */
interface StockView {
  qtyByCode: Map<string, string>;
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
    Promise.all([api.getReport(ReportId.STOCK_ON_HAND), api.listAlerts()]).then(
      ([report, alerts]) => {
        if (!current) return;
        const qtyByCode = new Map<string, string>();
        for (const row of report.rows) {
          if (row.rowKind === 'ITEM' && row.code && row.qty != null && !qtyByCode.has(row.code)) qtyByCode.set(row.code, row.qty);
        }
        const projectsByItem = new Map<string, Set<string>>();
        for (const alert of alerts.alerts) {
          if (alert.type !== AlertType.MIN_QTY || !alert.itemId) continue;
          const projects = projectsByItem.get(alert.itemId) ?? new Set<string>();
          projects.add(alert.projectId ?? '');
          projectsByItem.set(alert.itemId, projects);
        }
        setStock({ qtyByCode, lowByItemId: new Map([...projectsByItem].map(([id, projects]) => [id, projects.size])) });
      },
      () => { if (current) setStock('failed'); },
    );
    return () => { current = false; };
  }, [signedIn, api]);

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
            <WriteLink to="/items/new" className="flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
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
            <Button variant="ghost" onClick={() => void load()}>{t('common:actions.retry')}</Button>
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
                  <WriteLink to="/items/new" className="flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
                    {t('catalog:add')}
                  </WriteLink>
                )}
              />
            )}
          </Card>
        ) : (
          <div className="overflow-hidden rounded-card border border-slate-200 bg-white shadow-card">
            {/* Column heads for sm and up; the list rows carry the same words for a screen reader. */}
            <div aria-hidden="true" className="hidden items-center gap-3 border-b border-slate-200 px-4 py-2 text-xs font-semibold text-ink-muted sm:flex">
              <span className="min-w-0 flex-1">{t('catalog:columns.item')}</span>
              <span className="w-40 shrink-0 text-end">{onHandHeader}</span>
              <span className="w-44 shrink-0" />
            </div>
            <ul aria-label={t('catalog:listLabel')} className="divide-y divide-slate-200">
              {page.items.map((item) => {
                const qty = stock && stock !== 'failed' ? (stock.qtyByCode.get(item.code) ?? '0') : null;
                const lowIn = stock && stock !== 'failed' ? (stock.lowByItemId.get(item.id) ?? 0) : 0;
                return (
                  <li key={item.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 p-4 sm:flex-nowrap">
                    <div className="min-w-0 flex-1 basis-40">
                      <bdi className="block font-mono text-sm font-semibold text-ink">{item.code}</bdi>
                      <bdi className="block truncate text-ink-muted">{displayName(item, locale)}</bdi>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 sm:w-40">
                      <span className="tabular-nums text-ink">
                        <span className="sr-only">{onHandHeader}: </span>
                        {qty === null ? (
                          <>
                            <span aria-hidden="true">{DASH}</span>
                            <span className="sr-only">{t('catalog:notAvailable')}</span>
                          </>
                        ) : (
                          <bdi>{formatQty(qty, locale)}{'\u00A0'}<bdi className="text-ink-muted">{item.unit}</bdi></bdi>
                        )}
                      </span>
                      {lowIn > 0 && (
                        <Badge tone="danger">
                          {t('catalog:low')}
                          {companyWide && <span className="sr-only">{`: ${t('catalog:lowIn', { count: lowIn })}`}</span>}
                        </Badge>
                      )}
                    </div>
                    <div className="flex w-full shrink-0 items-center gap-3 sm:w-44 sm:justify-end">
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
                  </li>
                );
              })}
            </ul>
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
