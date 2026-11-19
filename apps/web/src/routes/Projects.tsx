import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { createProjectSchema, ERROR_CODES, formatInt, ProjectStatus, Role, type LocaleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type ProjectList } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';

export function Projects() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forError, forIssues } = useErrorText();
  const locale = i18n.language as LocaleValue;

  const [data, setData] = useState<ProjectList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | undefined>();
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
  const usage = data?.usage;
  // max null is "no limit": it must not reach `used >= max`, where null reads as 0.
  const limitReached = usage !== undefined && usage.max !== null && usage.used >= usage.max;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);
    const parsed = createProjectSchema.safeParse({ name });
    if (!parsed.success) {
      setNameError(forIssues(parsed.error.issues).name);
      return;
    }
    setNameError(undefined);
    setSaving(true);
    try {
      await api.createProject(parsed.data);
      setName('');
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
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('settings:projects.title')}</h1>

        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}

        {usage && (
          <p className="text-sm text-slate-600">
            {/* `count` picks the plural form (Arabic has six); the digits shown are formatted separately. */}
            {usage.max === null
              ? t('settings:projects.usageUnlimited', { count: usage.used, used: formatInt(usage.used, locale) })
              : t('settings:projects.usage', { count: usage.max, used: formatInt(usage.used, locale), max: formatInt(usage.max, locale) })}
          </p>
        )}

        {data && (data.projects.length === 0 ? (
          <p className="text-slate-600">{t('settings:projects.empty')}</p>
        ) : (
          <ul aria-label={t('settings:projects.listLabel')} className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {data.projects.map((project) => (
              <li key={project.id} className="flex items-center justify-between gap-3 p-4">
                <bdi className="font-semibold text-slate-900">{project.name}</bdi>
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
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                    {t('settings:projects.archived')}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ))}

        {canAdd && data && (
          <form onSubmit={(event) => void onSubmit(event)} noValidate className="max-w-md space-y-3">
            {createError && <Alert>{createError}</Alert>}
            <Field
              id="project-name"
              label={t('settings:projects.nameLabel')}
              hint={limitReached ? t('settings:projects.limitReached') : undefined}
              error={nameError}
            >
              <Input
                name="name"
                value={name}
                disabled={limitReached}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Button type="submit" loading={saving} disabled={limitReached}>{t('settings:projects.add')}</Button>
          </form>
        )}
      </main>
    </div>
  );
}
