import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { createProjectListEntrySchema, ProjectListKind, type ProjectListKindValue } from '@raseed/shared';
import { useApi, type Project, type ProjectLists as Lists } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { Alert } from '../components/ui/Alert';
import { Button, BACK_LINK } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { useFormErrors } from '../components/ui/formValidation';
import { PageHeader } from '../components/ui/PageHeader';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';
import { useToast } from '../components/ui/LiveAnnouncer';
import { LoadingStatus } from '../components/ui/LoadingStatus';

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
    <AppShell>
      <Page width="reading">
        <Link to="/settings/projects" className={BACK_LINK}>
          {t('settings:lists.back')}
        </Link>
        <PageHeader
          title={project ? t('settings:lists.title', { name: project.name, interpolation: { escapeValue: false } }) : t('settings:projects.title')}
          subtitle={t('settings:lists.intro')}
        />
        <ReadOnlyReason />

        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton onRetry={() => load()} />
          </div>
        )}

        {lists === null && loadError === null && <LoadingStatus rows={3} />}
        {lists && KINDS.map((kind) => (
          <KindSection key={kind} projectId={projectId} kind={kind} lists={lists} onChanged={load} />
        ))}
      </Page>
    </AppShell>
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
  const toast = useToast();
  const { t: tc } = useTranslation('common');
  const { errors, refuse, clear, formProps } = useFormErrors(() => {
    const parsed = createProjectListEntrySchema.safeParse({ kind, value });
    return parsed.success ? {} : forIssues(parsed.error.issues);
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // M22 Task 6 (D-190): the entry the manager asked to remove, until confirmed or cancelled; `removingBusy` while it runs.
  const [removing, setRemoving] = useState<{ id: string; value: string } | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const entries = lists[kind];

  async function onAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const parsed = createProjectListEntrySchema.safeParse({ kind, value });
    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), event.currentTarget);
      return;
    }
    clear();
    setSaving(true);
    try {
      await api.addProjectListEntry(projectId, parsed.data);
      setValue('');
      toast(tc('toast.added'));
      await onChanged();
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setSaving(false);
    }
  }

  async function onRemove(id: string) {
    setError(null);
    setRemovingBusy(true);
    try {
      await api.removeProjectListEntry(projectId, id);
      await onChanged();
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setRemovingBusy(false);
      setRemoving(null);
    }
  }

  return (
    <Card title={t(`lists.${kind}`)} className="space-y-3">
      {error && <Alert>{error}</Alert>}
      {entries.length === 0 ? (
        <EmptyState title={t('lists.empty')} />
      ) : (
        <ul className="divide-y divide-slate-100">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 py-1">
              <bdi className="text-ink">{entry.value}</bdi>
              <Button
                variant="ghost"
                writes
                className="min-h-11"
                aria-label={t('lists.remove', { value: entry.value, interpolation: { escapeValue: false } })}
                onClick={() => setRemoving({ id: entry.id, value: entry.value })}
              >
                {t('lists.removeShort')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(event) => void onAdd(event)} {...formProps} noValidate className="flex items-start gap-2">
        <div className="flex-1">
          <Field id={`new-${kind}`} label={t('lists.newValue')} error={errors['value']} required>
            <Input name="value" className="min-h-11" value={value} onChange={(event) => setValue(event.target.value)} />
          </Field>
        </div>
        <Button type="submit" writes loading={saving} className="mt-7 min-h-11">{t('lists.add')}</Button>
      </form>
      {removing && (
        <ConfirmDialog
          title={t('lists.removeConfirm.title', { value: removing.value, list: t(`lists.${kind}`), interpolation: { escapeValue: false } })}
          body={t('lists.removeConfirm.body')}
          confirm={t('lists.removeConfirm.confirm')}
          confirmVariant="danger"
          busy={removingBusy}
          onCancel={() => setRemoving(null)}
          onConfirm={() => void onRemove(removing.id)}
        />
      )}
    </Card>
  );
}
