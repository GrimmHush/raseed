import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { dayInZone, formatInt, ProjectStatus, Role, type LocaleValue, type StockCountSummary } from '@raseed/shared';
import { useApi, type Project } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { AppShell } from '../components/shell/AppShell';
import { CountStatusBadge } from '../components/stock-count/CountStatusBadge';
import { OutOfReach } from '../components/stock-count/LeftCounts';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Dialog } from '../components/ui/Dialog';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Page } from '../components/ui/Page';
import { PageHeader } from '../components/ui/PageHeader';
import { RetryButton } from '../components/ui/RetryButton';
import { SelectField } from '../components/ui/SelectField';
import { keptCounts } from '../offline/keptCounts';

/** The stock counts the reader's scope reaches, newest first (D-243). The stores manager starts one from here. */
export function StockCounts() {
  const { t, i18n } = useTranslation('counts');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const user = useAuth().session?.user;
  const userId = user?.id;
  const canStart = user?.role === Role.STORES_MANAGER;
  const timeZone = useCompanyTimeZone();
  const { forError } = useErrorText();
  const [rows, setRows] = useState<StockCountSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The stock counts that counts waited for here as the list was read. */
  const [keptBefore, setKeptBefore] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async (after?: string) => {
    // Before the list: a stock count begun meanwhile is not out of reach because it is not in it.
    if (!after) setKeptBefore(userId ? keptCounts.countsOf(userId) : []);
    try {
      const page = await api.listStockCounts(after ? { cursor: after } : {});
      setRows((current) => (after && current ? [...current, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setError(null);
    } catch (failure) {
      setError(forError(failure));
    }
  }, [api, forError, userId]);
  useEffect(() => { void load(); }, [load]);

  /** Counts of a stock count that wait on this device: opening it sends them (D-246). */
  const waiting = (id: string) => (user ? Object.keys(keptCounts.of(user.id, id).drafts).length : 0);
  // Once every stock count in reach is here, the others that counts wait for are out of it.
  const away = rows && cursor === null && !error ? keptBefore.filter((id) => !rows.some((row) => row.id === id)) : [];
  const loading = rows === null && error === null;
  return (
    <AppShell>
      <Page width="reading" busy={loading}>
        <PageHeader
          title={t('title')}
          subtitle={t('intro')}
          actions={canStart && <Button writes onClick={() => setStarting(true)}>{t('start.open')}</Button>}
        />
        {canStart && <ReadOnlyReason />}
        {error && (
          <div className="space-y-2">
            <Alert>{error}</Alert>
            <RetryButton onRetry={() => load()} />
          </div>
        )}
        {loading && <LoadingStatus />}
        <OutOfReach countIds={away} />
        {rows?.length === 0 && !error && (
          <Card><EmptyState title={t('empty')} body={t(canStart ? 'start.body' : 'emptyView')} /></Card>
        )}
        {rows && rows.length > 0 && (
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-card bg-card shadow-card">
            {rows.map((row) => (
              <li key={row.id}>
                <Link to={`/stock-counts/${row.id}`} className="flex min-h-11 items-center justify-between gap-3 px-4 py-4 transition duration-150 hover:bg-surface sm:px-6">
                  <span className="min-w-0 space-y-0.5">
                    <span className="block font-semibold text-ink"><bdi>{row.project.name}</bdi></span>
                    <span className="block text-xs text-ink-muted">
                      <bdi>{dayInZone(row.createdAt, timeZone)}</bdi> · {t('progress', { counted: formatInt(row.counted, locale), total: formatInt(row.total, locale) })}
                    </span>
                    {waiting(row.id) > 0 && <span className="block text-sm text-warning-700">{t('waiting', { n: formatInt(waiting(row.id), locale) })}</span>}
                  </span>
                  <span className="shrink-0"><CountStatusBadge status={row.status} /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {cursor && (
          <Button variant="secondary" loading={more} onClick={() => { setMore(true); void load(cursor).finally(() => setMore(false)); }}>{t('more')}</Button>
        )}
        {starting && <StartDialog onClose={() => setStarting(false)} />}
      </Page>
    </AppShell>
  );
}

/** Starts a count and opens it; mounted only while wanted. */
function StartDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['counts', 'common']);
  const api = useApi();
  const navigate = useNavigate();
  const { forError } = useErrorText();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    api.listProjects().then(
      (answer) => { if (live) setProjects(answer.projects.filter((p) => p.status === ProjectStatus.ACTIVE)); },
      (error: unknown) => { if (live) setFailure(forError(error)); },
    );
    return () => { live = false; };
  }, [api, forError]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMissing(projectId === '');
    if (projectId === '') return;
    setFailure(null);
    setSaving(true);
    try {
      const { id } = await api.startStockCount({ projectId, ...(note.trim() ? { note: note.trim() } : {}) });
      void navigate(`/stock-counts/${id}`);
    } catch (error) {
      setFailure(forError(error));
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={saving ? () => undefined : onClose} title={t('counts:start.title')}>
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
        <p className="text-sm text-ink-muted">{t('counts:start.body')}</p>
        {failure && <Alert>{failure}</Alert>}
        <SelectField id="count-project" label={t('counts:start.project')} error={missing ? t('counts:start.missing') : undefined} required value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">{t('counts:start.choose')}</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </SelectField>
        <Field id="count-note" label={t('counts:start.note')}>
          <Input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <ReadOnlyReason />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={saving} onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" writes loading={saving}>{t('counts:start.open')}</Button>
        </div>
      </form>
    </Dialog>
  );
}
