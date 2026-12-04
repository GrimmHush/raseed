import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { createProjectListEntrySchema, ProjectListKind, type ProjectListKindValue } from '@raseed/shared';
import { useApi, type Project, type ProjectLists as Lists } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';

const KINDS = [ProjectListKind.BLOCK, ProjectListKind.FLOOR, ProjectListKind.ELEMENT] as const;

/**
 * A project's block, floor and element lists (D-025), kept by the stores manager. Values are added or removed, never
 * renamed. The route is guarded by role; the API is what refuses anyone else.
 */
export function ProjectLists() {
  const { t } = useTranslation(['settings', 'common']);
  const { projectId = '' } = useParams();
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const [project, setProject] = useState<Project | null>(null);
  const [lists, setLists] = useState<Lists | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [all, found] = await Promise.all([api.listProjects(), api.getProjectLists(projectId)]);
      setProject(all.projects.find((p) => p.id === projectId) ?? null);
      setLists(found);
      setLoadError(null);
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError, projectId]);

  // Waits for the session: the first render can precede the boot-time restore.
  const signedIn = session !== null;
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  if (!session) return null;

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
        <Link to="/settings/projects" className="inline-block min-h-11 py-2.5 text-sm font-semibold text-brand-700 underline">
          {t('settings:lists.back')}
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">
          {project ? t('settings:lists.title', { name: project.name, interpolation: { escapeValue: false } }) : t('settings:projects.title')}
        </h1>
        <p className="text-sm text-slate-600">{t('settings:lists.intro')}</p>
        <ReadOnlyReason />

        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}

        {lists && KINDS.map((kind) => (
          <KindSection key={kind} projectId={projectId} kind={kind} lists={lists} onChanged={load} />
        ))}
      </main>
    </div>
  );
}

function KindSection({ projectId, kind, lists, onChanged }: {
  projectId: string;
  kind: ProjectListKindValue;
  lists: Lists;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation('settings');
  const api = useApi();
  const { forError, forIssues } = useErrorText();
  const [value, setValue] = useState('');
  const [valueError, setValueError] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const entries = lists[kind];
  const headingId = `list-${kind}`;

  async function onAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = createProjectListEntrySchema.safeParse({ kind, value });
    if (!parsed.success) {
      setValueError(forIssues(parsed.error.issues).value);
      return;
    }
    setValueError(undefined);
    setSaving(true);
    try {
      await api.addProjectListEntry(projectId, parsed.data);
      setValue('');
      await onChanged();
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setSaving(false);
    }
  }

  async function onRemove(id: string) {
    setError(null);
    try {
      await api.removeProjectListEntry(projectId, id);
      await onChanged();
    } catch (failure) {
      setError(forError(failure));
    }
  }

  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 id={headingId} className="text-lg font-semibold text-slate-900">{t(`lists.${kind}`)}</h2>
      {error && <Alert>{error}</Alert>}
      {entries.length === 0 ? (
        <p className="text-sm text-slate-600">{t('lists.empty')}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 py-1">
              <bdi className="text-slate-900">{entry.value}</bdi>
              <Button
                variant="ghost"
                writes
                className="min-h-11"
                aria-label={t('lists.remove', { value: entry.value, interpolation: { escapeValue: false } })}
                onClick={() => void onRemove(entry.id)}
              >
                {t('lists.removeShort')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(event) => void onAdd(event)} noValidate className="flex items-start gap-2">
        <div className="flex-1">
          <Field id={`new-${kind}`} label={t('lists.newValue')} error={valueError}>
            <Input className="min-h-11" value={value} onChange={(event) => setValue(event.target.value)} />
          </Field>
        </div>
        <Button type="submit" writes loading={saving} className="mt-7 min-h-11">{t('lists.add')}</Button>
      </form>
    </section>
  );
}
