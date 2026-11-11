import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { createUserSchema, ERROR_CODES, formatInt, ProjectStatus, Role, type LocaleValue, type RoleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Project, type User, type UserList } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { isolateName } from '../components/isolateName';
import { TemporaryPasswordDialog } from '../components/TemporaryPasswordDialog';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';

const ROLES = Object.values(Role) as RoleValue[];
const SELECT_CLASS =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-start text-base outline-none focus:ring-2 focus:ring-brand-500/40';

/** Field wires an `invalid` prop a <select> does not take, so selects get their own label wiring. */
function SelectField({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold text-slate-700">{label}</label>
      {children}
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

interface Editing { id: string; role: RoleValue; homeProjectId: string }
interface Issued { name: string; password: string }

export function Users() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forError, forIssues } = useErrorText();
  const locale = i18n.language as LocaleValue;

  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectId, setProjectId] = useState('');
  const [data, setData] = useState<UserList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reauthName, setReauthName] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<RoleValue>(Role.STOREKEEPER);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [createError, setCreateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The one place the temporary password lives: component state, cleared on Done.
  const [issued, setIssued] = useState<Issued | null>(null);

  const homeProjectId = session?.user.homeProjectId ?? null;
  const signedIn = session !== null;

  const loadProjects = useCallback(async () => {
    try {
      const { projects: all } = await api.listProjects();
      setProjects(all);
      setLoadError(null);
      const active = all.filter((p) => p.status === ProjectStatus.ACTIVE);
      // Start on the caller's own project, else the first active one, else none (a brand-new company).
      // Only when nothing is chosen yet, so a re-read never moves the manager's selection.
      setProjectId((chosen) => chosen || (active.find((p) => p.id === homeProjectId)?.id ?? active[0]?.id ?? ''));
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError, homeProjectId]);

  // Waits for the session: the first render can precede the boot-time restore.
  useEffect(() => { if (signedIn) void loadProjects(); }, [signedIn, loadProjects]);

  // A slow answer for a project the manager has already switched away from must not overwrite the current one.
  const latest = useRef(0);
  const loadUsers = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const result = await api.listUsers(projectId || undefined);
      if (ticket !== latest.current) return;
      setData(result);
      setLoadError(null);
    } catch (error) {
      if (ticket === latest.current) setLoadError(forError(error));
    }
  }, [api, forError, projectId]);

  const projectsLoaded = projects !== null;
  useEffect(() => { if (projectsLoaded) void loadUsers(); }, [projectsLoaded, loadUsers]);

  if (!session) return null;

  const canManage = session.user.role === Role.MANAGEMENT;
  const seats = data?.seats ?? null;
  const seatsFull = seats !== null && seats.used >= seats.total;
  const selected = projects?.find((p) => p.id === projectId);

  async function retry() {
    setLoadError(null);
    await (projects === null ? loadProjects() : loadUsers());
  }

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);
    const parsed = createUserSchema.safeParse({
      name,
      email: email.trim() || undefined,
      phone: phone.trim() || undefined,
      role,
      homeProjectId: projectId,
    });
    if (!parsed.success) {
      setFieldErrors(forIssues(parsed.error.issues));
      return;
    }
    setFieldErrors({});
    setSaving(true);
    try {
      const created = await api.createUser(parsed.data);
      setIssued({ name: created.user.name, password: created.temporaryPassword });
      setName('');
      setEmail('');
      setPhone('');
      setRole(Role.STOREKEEPER);
      await loadUsers();
    } catch (error) {
      setCreateError(forError(error));
      // The page's idea of the seats was stale; show what the server now says.
      if (error instanceof ApiError && error.code === ERROR_CODES.SEAT_LIMIT) await loadUsers();
    } finally {
      setSaving(false);
    }
  }

  /** Runs one action on one user, then re-reads the list so the seat count is the server's. */
  async function act(target: User, run: () => Promise<{ reauthRequired: boolean }>) {
    setActionError(null);
    setReauthName(null);
    setBusyId(target.id);
    try {
      const result = await run();
      setEditing(null);
      if (result.reauthRequired) setReauthName(target.name);
      await loadUsers();
    } catch (error) {
      setActionError(forError(error));
      if (error instanceof ApiError && error.code === ERROR_CODES.SEAT_LIMIT) await loadUsers();
    } finally {
      setBusyId(null);
    }
  }

  function saveEdit(target: User, draft: Editing) {
    const changes = {
      ...(draft.role !== target.role ? { role: draft.role } : {}),
      ...(draft.homeProjectId !== target.homeProjectId ? { homeProjectId: draft.homeProjectId } : {}),
    };
    if (Object.keys(changes).length === 0) {
      setEditing(null);
      return;
    }
    void act(target, () => api.updateUser(target.id, changes));
  }

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('settings:users.title')}</h1>

        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" onClick={() => void retry()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {actionError && <Alert>{actionError}</Alert>}
        {reauthName && (
          <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
            {isolateName(t, 'settings:users.reauthNotice', reauthName)}
          </p>
        )}

        {projects && projects.length > 0 && (
          <div className="max-w-xs">
            <SelectField id="users-project" label={t('settings:users.projectLabel')}>
              <select
                id="users-project"
                value={projectId}
                onChange={(event) => { setProjectId(event.target.value); setEditing(null); }}
                className={SELECT_CLASS}
              >
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </SelectField>
          </div>
        )}

        {data && (seats ? (
          <p className="text-sm font-semibold text-slate-700">
            {/* `count` picks the plural form (Arabic has six); the digits shown are formatted separately. */}
            {t('settings:users.seats', { count: seats.total, used: formatInt(seats.used, locale), total: formatInt(seats.total, locale) })}
          </p>
        ) : (
          // seats null is not a failure: no project exists to count seats in yet.
          <p className="text-sm text-slate-600">{t('settings:users.seatsNone')}</p>
        ))}

        {data && (data.users.length === 0 ? (
          <p className="text-slate-600">{t('settings:users.empty')}</p>
        ) : (
          <ul aria-label={t('settings:users.listLabel')} className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {data.users.map((u) => {
              const isEditing = editing?.id === u.id;
              const isSelf = u.id === session.user.id;
              return (
                <li key={u.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <bdi className="font-semibold text-slate-900">{u.name}</bdi>
                        {!u.active && (
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                            {t('settings:users.inactive')}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-slate-600">
                        {t(`settings:users.roles.${u.role}`)}
                        {(u.email ?? u.phone) && <> · <bdi>{u.email ?? u.phone}</bdi></>}
                      </p>
                    </div>
                    {/* POST/PATCH /users are MANAGEMENT-only, and the API refuses changing yourself. */}
                    {canManage && !isSelf && !isEditing && (
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          className="min-h-11"
                          disabled={busyId === u.id}
                          onClick={() => setEditing({ id: u.id, role: u.role, homeProjectId: u.homeProjectId ?? projectId })}
                        >
                          {t('settings:users.edit')}
                        </Button>
                        {u.active ? (
                          <Button variant="ghost" className="min-h-11" disabled={busyId === u.id} onClick={() => void act(u, () => api.deactivateUser(u.id))}>
                            {t('settings:users.deactivate')}
                          </Button>
                        ) : (
                          <Button variant="ghost" className="min-h-11" disabled={busyId === u.id} onClick={() => void act(u, () => api.reactivateUser(u.id))}>
                            {t('settings:users.reactivate')}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  {isEditing && editing && (
                    <div className="max-w-md space-y-3">
                      <SelectField id={`role-${u.id}`} label={t('settings:users.editRole', { name: u.name })}>
                        <select
                          id={`role-${u.id}`}
                          value={editing.role}
                          onChange={(event) => setEditing({ ...editing, role: event.target.value as RoleValue })}
                          className={SELECT_CLASS}
                        >
                          {ROLES.map((r) => <option key={r} value={r}>{t(`settings:users.roles.${r}`)}</option>)}
                        </select>
                      </SelectField>
                      <SelectField id={`project-${u.id}`} label={t('settings:users.editProject', { name: u.name })} hint={t('settings:users.editHint')}>
                        <select
                          id={`project-${u.id}`}
                          value={editing.homeProjectId}
                          onChange={(event) => setEditing({ ...editing, homeProjectId: event.target.value })}
                          className={SELECT_CLASS}
                        >
                          {projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </SelectField>
                      <div className="flex gap-2">
                        <Button className="min-h-11" loading={busyId === u.id} onClick={() => saveEdit(u, editing)}>
                          {t('common:actions.save')}
                        </Button>
                        <Button variant="ghost" className="min-h-11" onClick={() => setEditing(null)}>
                          {t('common:actions.cancel')}
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ))}

        {canManage && data && selected && (
          <form onSubmit={(event) => void onCreate(event)} noValidate className="max-w-md space-y-3">
            {createError && <Alert>{createError}</Alert>}
            <p className="text-sm text-slate-600">{isolateName(t, 'settings:users.joins', selected.name)}</p>
            {/* A standing fact, not an event: a plain note, so it is not announced as an alert on every load. */}
            {seatsFull && <p className="text-sm font-medium text-amber-800">{t('settings:users.seatsFull')}</p>}
            <Field id="user-name" label={t('settings:users.nameLabel')} error={fieldErrors['name']}>
              <Input name="name" value={name} disabled={seatsFull} autoComplete="off" onChange={(event) => setName(event.target.value)} />
            </Field>
            {/* An email address and a phone number read LTR whatever the page language. */}
            <Field id="user-email" label={t('settings:users.emailLabel')} error={fieldErrors['email']}>
              <Input
                name="email" type="email" ltr value={email} disabled={seatsFull} autoComplete="off" autoCapitalize="none"
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field id="user-phone" label={t('settings:users.phoneLabel')} error={fieldErrors['phone']}>
              <Input
                name="phone" type="tel" ltr value={phone} disabled={seatsFull} autoComplete="off"
                onChange={(event) => setPhone(event.target.value)}
              />
            </Field>
            <SelectField id="user-role" label={t('settings:users.roleLabel')}>
              <select
                id="user-role"
                value={role}
                disabled={seatsFull}
                onChange={(event) => setRole(event.target.value as RoleValue)}
                className={SELECT_CLASS}
              >
                {ROLES.map((r) => <option key={r} value={r}>{t(`settings:users.roles.${r}`)}</option>)}
              </select>
            </SelectField>
            <Button type="submit" loading={saving} disabled={seatsFull} className="min-h-11">{t('settings:users.add')}</Button>
          </form>
        )}
      </main>

      {issued && (
        <TemporaryPasswordDialog userName={issued.name} password={issued.password} onDone={() => setIssued(null)} />
      )}
    </div>
  );
}
