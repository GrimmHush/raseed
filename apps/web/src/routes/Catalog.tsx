import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Role, type LocaleValue } from '@raseed/shared';
import { useApi, type ItemPage } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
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

const SEARCH_DELAY_MS = 300;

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

  return (
    <AppShell>
      <main id="main" aria-busy={loading || undefined} className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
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
          <ul aria-label={t('catalog:listLabel')} className="divide-y divide-slate-200 rounded-card border border-slate-200 bg-white shadow-card">
            {page.items.map((item) => (
              <li key={item.id} className="flex min-h-14 items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <bdi className="block font-mono text-sm font-semibold text-ink">{item.code}</bdi>
                  <bdi className="block truncate text-ink-muted">{displayName(item, locale)}</bdi>
                </div>
                <div className="flex shrink-0 items-center gap-3">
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
            ))}
          </ul>
        ))}

        {page?.nextCursor && (
          <Button variant="ghost" loading={loadingMore} onClick={() => void loadMore()}>{t('catalog:loadMore')}</Button>
        )}

        <CategoryPanel />
      </main>
    </AppShell>
  );
}
