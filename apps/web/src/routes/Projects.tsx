import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { createProjectSchema, ERROR_CODES, formatInt, PlanId, ProjectStatus, Role, type LocaleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Project, type ProjectList } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { useCanWrite, useSubscription } from '../auth/useSubscription';
import { AppShell } from '../components/shell/AppShell';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { isStaleWrite, StaleWriteAlert } from '../components/StaleWriteAlert';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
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

type ProjectToggle = 'requireApprovalOverPlan' | 'storekeeperCanEnterPrices';
const TOGGLES: readonly ProjectToggle[] = ['requireApprovalOverPlan', 'storekeeperCanEnterPrices'];

/**
 * The two per-project settings MANAGEMENT and STORES_MANAGER may change (HANDOVER section 4, ruling
 * M3a-R12): approval for issues beyond plan (D-026) and storekeepers entering prices. Each box saves
 * on its own with PATCH /projects/:id and shows what the server answered; a refusal is explained
 * and the box keeps the stored value. Each save sends the version the project was loaded at (O8, D-128); when someone
 * changed the project since, the refusal offers to read the list again.
 */
function ProjectSettings({ project, onSaved, onReload }: { project: Project; onSaved: (next: Project) => void; onReload: () => void }) {
  const canWrite = useCanWrite();
  const { t } = useTranslation('settings');
  const api = useApi();
  const { forError } = useErrorText();
  const [busy, setBusy] = useState<ProjectToggle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  async function toggle(key: ProjectToggle, value: boolean) {
    setError(null);
    setStale(false);
    setBusy(key);
    try {
      onSaved(await api.updateProject(project.id, { [key]: value, version: project.version }));
    } catch (failure) {
      if (isStaleWrite(failure)) setStale(true);
      else setError(forError(failure));
    } finally {
      setBusy(null);
    }
  }

  return (
    <fieldset
      className="w-full space-y-1"
      aria-label={t('projects.settingsLabel', { name: project.name, interpolation: { escapeValue: false } })}
    >
      {TOGGLES.map((key) => (
        <label key={key} className="flex min-h-11 items-center gap-3 text-sm text-ink">
          <input
            type="checkbox"
            className="size-5"
            checked={project[key]}
            disabled={busy !== null || !canWrite}
            onChange={(event) => void toggle(key, event.target.checked)}
          />
          {t(`projects.${key}`)}
        </label>
      ))}
      {error && <Alert>{error}</Alert>}
      {stale && <StaleWriteAlert onReload={() => { setStale(false); onReload(); }} />}
    </fieldset>
  );
}

/**
 * MANAGEMENT's Archive control for one active project (the M6 leftover: a company over its plan after a
 * downgrade is told to archive projects, PLAN_DOWNGRADE_BLOCKED). The confirm is inline, never a browser
 * dialog. It is not `writes`: archiving only frees a seat or a project and the API lets it through while
 * READ_ONLY (D-049), so a read-only company can still make room to renew on a smaller plan.
 */
function ArchiveProject({ project, onArchived }: { project: Project; onArchived: (next: Project) => void }) {
  const { t } = useTranslation('settings');
  const api = useApi();
  const { forError } = useErrorText();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = { name: project.name, interpolation: { escapeValue: false } };

  async function archive() {
    setError(null);
    setBusy(true);
    try {
      onArchived(await api.archiveProject(project.id));
    } catch (failure) {
      setError(forError(failure));
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-2">
      {error && <Alert>{error}</Alert>}
      {confirming ? (
        <div role="group" aria-label={t('projects.archiveConfirmLabel', name)} className="space-y-2">
          <p className="text-sm text-ink">{t('projects.archiveConfirm', name)}</p>
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} onClick={() => void archive()}>{t('projects.archiveConfirmButton')}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { setConfirming(false); setError(null); }}>
              {t('projects.archiveCancel')}
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="ghost" className="-ms-5" aria-label={t('projects.archiveLabel', name)} onClick={() => setConfirming(true)}>
          {t('projects.archive')}
        </Button>
      )}
    </div>
  );
}

/**
 * D-238: MANAGEMENT's way back for an archived project, confirmed inline like Archive. It adds usage, so it `writes`, and a
 * refusal (the plan's limit, the seats) is shown in the row. After the trial the extra seats do not return: the confirm
 * says so when the project had any; the server decides.
 */
function RestoreProject({ project, onRestored }: { project: Project; onRestored: (next: Project) => void }) {
  const { t } = useTranslation('settings');
  const api = useApi();
  const { forError } = useErrorText();
  const { subscription } = useSubscription();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = { name: project.name, interpolation: { escapeValue: false } };
  const losesSeats = project.extraSeats > 0 && subscription != null && subscription.status !== 'TRIALING';

  async function restore() {
    setError(null);
    setBusy(true);
    try {
      onRestored(await api.restoreProject(project.id));
    } catch (failure) {
      // The code's own text offers an extra seat, which an archived project cannot be given.
      const seats = failure instanceof ApiError && failure.code === ERROR_CODES.SEAT_LIMIT;
      setError(seats ? t('projects.restoreSeatLimit') : forError(failure));
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-2">
      {error && <Alert>{error}</Alert>}
      {confirming ? (
        <div role="group" aria-label={t('projects.restoreConfirmLabel', name)} className="space-y-2">
          <p className="text-sm text-ink">
            {t('projects.restoreConfirm', name)}
            {losesSeats && <> {t('projects.restoreNoSeats')}</>}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button writes loading={busy} onClick={() => void restore()}>{t('projects.restoreConfirmButton')}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { setConfirming(false); setError(null); }}>
              {t('projects.archiveCancel')}
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="ghost" writes className="-ms-5" aria-label={t('projects.restoreLabel', name)} onClick={() => setConfirming(true)}>
          {t('projects.restore')}
        </Button>
      )}
    </div>
  );
}

export function Projects() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forError, forIssues } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const { subscription } = useSubscription();

  const [data, setData] = useState<ProjectList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const toast = useToast();
  const { t: tc } = useTranslation('common');
  const { errors, refuse, clear, formProps } = useFormErrors(() => {
    const parsed = createProjectSchema.safeParse({ name });
    return parsed.success ? {} : forIssues(parsed.error.issues);
  });
  const [createError, setCreateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.listProjects());
      setLoadError(null);
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError]);

  // Waits for the session: the first render can precede the boot-time restore.
  const signedIn = session !== null;
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  if (!session) return null;

  // POST /projects is MANAGEMENT-only. A STORES_MANAGER also receives `usage`, but
  // would only ever be refused, so the control is withheld rather than disabled.
  const canAdd = session.user.role === Role.MANAGEMENT;
  // The block, floor and element lists are the stores manager's to maintain (D-025).
  const canManageLists = session.user.role === Role.STORES_MANAGER;
  // PATCH /projects/:id admits both for these two settings (section 4); the API decides the rest.
  const canEditSettings = session.user.role === Role.MANAGEMENT || session.user.role === Role.STORES_MANAGER;
  const replaceProject = (next: Project) =>
    setData((current) => (current ? { ...current, projects: current.projects.map((p) => (p.id === next.id ? next : p)) } : current));
  // An archived project no longer counts against the plan's limit and a restored one does again: the usage line follows.
  const counted = (next: Project, change: 1 | -1) =>
    setData((current) =>
      current
        ? {
            projects: current.projects.map((p) => (p.id === next.id ? next : p)),
            usage: current.usage && { ...current.usage, used: Math.max(0, current.usage.used + change) },
          }
        : current,
    );
  const usage = data?.usage;
  // max null is "no limit": it must not reach `used >= max`, where null reads as 0.
  const limitReached = usage !== undefined && usage.max !== null && usage.used >= usage.max;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);
    const parsed = createProjectSchema.safeParse({ name });
    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), event.currentTarget);
      return;
    }
    clear();
    setSaving(true);
    try {
      await api.createProject(parsed.data);
      setName('');
      toast(tc('toast.added'));
      await load();
    } catch (error) {
      setCreateError(forError(error));
      // The page's idea of the limit was stale; show what the server now says.
      if (error instanceof ApiError && error.code === ERROR_CODES.PLAN_PROJECT_LIMIT) await load();
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell>
      <Page width="data">
        <PageHeader title={t('settings:projects.title')} />
        {(canAdd || canEditSettings) && <ReadOnlyReason />}

        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton onRetry={() => load()} />
          </div>
        )}

        {data === null && loadError === null && <LoadingStatus rows={3} />}
        {usage && (
          <p className="text-sm text-ink-muted">
            {/* `count` picks the plural form (Arabic has six); the digits shown are formatted separately. */}
            {usage.max === null
              ? t('settings:projects.usageUnlimited', { count: usage.used, used: formatInt(usage.used, locale) })
              : t('settings:projects.usage', { count: usage.max, used: formatInt(usage.used, locale), max: formatInt(usage.max, locale) })}
          </p>
        )}

        {data && (
          <Card title={t('settings:projects.listLabel')}>
            {data.projects.length === 0 ? (
              <EmptyState title={t('settings:projects.empty')} />
            ) : (
              <ul aria-label={t('settings:projects.listLabel')} className="-mx-5 -mb-5 divide-y divide-slate-200 border-t border-slate-200 sm:-mx-7 sm:-mb-7">
                {data.projects.map((project) => (
                  <li key={project.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-7">
                    <bdi className="font-semibold text-ink">{project.name}</bdi>
                    {canManageLists && (
                      <Link
                        to={`/settings/projects/${project.id}/lists`}
                        aria-label={t('settings:projects.manageListsLabel', { name: project.name, interpolation: { escapeValue: false } })}
                        className="ms-auto inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline"
                      >
                        {t('settings:projects.manageLists')}
                      </Link>
                    )}
                    {project.status === ProjectStatus.ARCHIVED && (
                      <Badge tone="neutral">{t('settings:projects.archived')}</Badge>
                    )}
                    {/* An archived project refuses every change (PROJECT_ARCHIVED), so it offers only its restore. */}
                    {canEditSettings && project.status !== ProjectStatus.ARCHIVED && (
                      <ProjectSettings project={project} onSaved={replaceProject} onReload={() => void load()} />
                    )}
                    {canAdd && project.status !== ProjectStatus.ARCHIVED && <ArchiveProject project={project} onArchived={(next) => counted(next, -1)} />}
                    {canAdd && project.status === ProjectStatus.ARCHIVED && <RestoreProject project={project} onRestored={(next) => counted(next, 1)} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {canAdd && data && (
          <Card tour="add">
            <form onSubmit={(event) => void onSubmit(event)} {...formProps} noValidate className="max-w-md space-y-3">
              {createError && <Alert>{createError}</Alert>}
              <Field
                id="project-name"
                label={t('settings:projects.nameLabel')}
                hint={limitReached ? (
                  <>
                    {t('settings:projects.limitReached')}{' '}
                    <Link to="/settings/billing" className="font-semibold text-brand-700 underline">{t('settings:projects.buyExtra')}</Link>
                    {subscription?.planId !== PlanId.ENTERPRISE && <> {t('settings:projects.limitUpgrade')}</>}
                  </>
                ) : undefined}
                error={errors['name']}
                required
              >
                <Input
                  name="name"
                  value={name}
                  disabled={limitReached}
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>
              <Button type="submit" writes loading={saving} disabled={limitReached}>{t('settings:projects.add')}</Button>
          </form>
          </Card>
        )}
      </Page>
    </AppShell>
  );
}
