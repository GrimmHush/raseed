import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, dayInZone, Role } from '@raseed/shared';
import { useApi, type Project, type TransferListItem } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { TransferStatusBadge } from '../components/TransferStatusBadge';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { SelectField } from '../components/ui/SelectField';

type Tab = 'all' | 'incoming' | 'outgoing';

/** Wraps a user-supplied name so it cannot reorder the punctuation of an Arabic sentence. */
const isolate = (name: string) => `⁨${name}⁩`;

/**
 * Transfers in and out. A scoped role sees only the two tabs relative to its home project (the API scopes the
 * list); a company-wide role also gets All and a project filter, which is what a direction is relative to.
 */
export function Transfers() {
  const { t } = useTranslation(['transfers', 'common']);
  const api = useApi();
  const { session } = useAuth();
  const timeZone = useCompanyTimeZone();
  const { forError } = useErrorText();
  const role = session?.user.role;
  const companyWide = role !== undefined && (COMPANY_WIDE_ROLES as readonly string[]).includes(role);
  const canDispatch = role === Role.STOREKEEPER || role === Role.STORES_MANAGER;

  const [chosen, setTab] = useState<Tab | null>(null);
  // Until the reader picks a tab, the default follows the role, which is known only once the session is.
  const tab: Tab = chosen ?? (companyWide ? 'all' : 'incoming');
  const [projectId, setProjectId] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [rows, setRows] = useState<TransferListItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (!companyWide) return;
    api.listProjects().then((r) => setProjects(r.projects), () => undefined);
  }, [api, companyWide]);

  const direction = tab === 'all' ? undefined : tab;
  const load = useCallback(async (after?: string) => {
    try {
      const page = await api.listTransfers({
        ...(direction ? { direction } : {}),
        ...(projectId ? { projectId } : {}),
        ...(after ? { cursor: after } : {}),
      });
      setRows((current) => (after && current ? [...current, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setError(null);
    } catch (failure) {
      setError(forError(failure));
    }
  }, [api, forError, direction, projectId]);

  useEffect(() => {
    // The default tab depends on the role, so nothing is asked for before the session is known.
    if (role === undefined) return;
    setRows(null);
    void load();
  }, [load, role]);

  const tabs: Tab[] = companyWide ? ['all', 'incoming', 'outgoing'] : ['incoming', 'outgoing'];

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-3xl space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-slate-900">{t('transfers:title')}</h1>
          {canDispatch && (
            <Link to="/transfers/new" className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-600">
              {t('transfers:newTransfer')}
            </Link>
          )}
        </div>

        <div role="tablist" aria-label={t('transfers:tabs.label')} className="flex gap-1 border-b border-slate-200">
          {tabs.map((option) => (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={tab === option}
              onClick={() => setTab(option)}
              className={`min-h-11 border-b-2 px-4 text-sm font-semibold ${tab === option ? 'border-brand-700 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
            >
              {t(`transfers:tabs.${option}`)}
            </button>
          ))}
        </div>

        {companyWide && (
          <SelectField id="transfer-project" label={t('transfers:filter.project')} className="min-h-11" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
            <option value="">{t('transfers:filter.allProjects')}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>
        )}

        {error && (
          <div className="space-y-2">
            <Alert>{error}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {rows && rows.length === 0 && !error && <p className="text-slate-600">{t('transfers:list.empty')}</p>}
        {rows && rows.length > 0 && (
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {rows.map((row) => (
              <li key={row.id}>
                <Link to={`/transfers/${row.id}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-3 hover:bg-slate-50">
                  <span className="min-w-0 space-y-0.5">
                    <span className="block font-semibold text-slate-900">
                      {t('transfers:list.route', { from: isolate(row.from.name), to: isolate(row.to.name) })}
                    </span>
                    <span className="block text-xs text-slate-500">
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
      </main>
    </div>
  );
}
