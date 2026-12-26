import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { flushSync } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { ERROR_CODES, formatInt, ProjectStatus, Role, type LocaleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Project, type User, type UserList } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AddUserForm } from '../components/AddUserForm';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { AppShell } from '../components/shell/AppShell';
import { isolateName } from '../components/isolateName';
import { TemporaryPasswordDialog } from '../components/TemporaryPasswordDialog';
import { UserRow, type UserChanges } from '../components/UserRow';
import { Alert } from '../components/ui/Alert';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { SelectField } from '../components/ui/SelectField';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';

interface Issued { name: string; password: string; invited?: boolean }

/**
 * Users and seats for one project at a time. This component owns what is loaded
 * (the projects, the chosen project, that project's users and seats) and the
 * one-time password; the row editor and the add form own their own inputs.
 */
export function Users() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;

  const [projects, setProjects] = useState<Project[] | null>(null);
  // Every user, company-wide roles included, carries a home project (D-015): the users are asked for at once from it
  // (M22 Task 7), and the list of projects confirms or replaces it when it arrives.
  // Billing links here for one project's people (`?project=`, D-233); one the list does not have is replaced as any other.
  const [params] = useSearchParams();
  const [projectId, setProjectId] = useState(() => params.get('project') ?? session?.user.homeProjectId ?? '');
  const [data, setData] = useState<UserList | null>(null);
  // The projects' own failure, and the users read's failure with the project it belongs to: the failure of a project
  // the list has not confirmed is not shown (the list may replace it).
  const [listError, setListError] = useState<string | null>(null);
  const [usersError, setUsersError] = useState<{ projectId: string; message: string } | null>(null);
  // Set when the manager picks a project: from then on no default may move the selection.
  const userChose = useRef(false);
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const [actionError, setActionError] = useState<string | null>(null);
  const [reauthName, setReauthName] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // The one place the temporary password lives: component state, cleared on Done.
  const [issued, setIssued] = useState<Issued | null>(null);
  // M8 Task 10 (R8): the user whose password the manager asked to reset, until confirmed or cancelled.
  const [resetting, setResetting] = useState<User | null>(null);
  const resetOpenerRef = useRef<HTMLElement | null>(null);
  // M22 Task 6 (D-190): the user the manager asked to deactivate, until confirmed or cancelled.
  const [deactivating, setDeactivating] = useState<User | null>(null);
  // M14 (O1, D-110): the user whose two-step sign-in the manager asked to reset, until confirmed or cancelled.
  const [resettingMfa, setResettingMfa] = useState<User | null>(null);
  const [mfaResetName, setMfaResetName] = useState<string | null>(null);
  // After a reset the row's button is gone: focus goes to the line that says it was done.
  const mfaResetDoneRef = useRef<HTMLParagraphElement>(null);
  const actionErrorRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  // Where focus was when the user was added, to return to when the password dialog closes.
  const openerRef = useRef<HTMLElement | null>(null);

  const homeProjectId = session?.user.homeProjectId ?? null;
  const signedIn = session !== null;

  // While the password is showing, nothing behind the dialog can be reached by keyboard,
  // pointer or screen reader. (React 18 has no `inert` prop, so it is set directly.)
  useEffect(() => {
    pageRef.current?.toggleAttribute('inert', issued !== null);
  }, [issued, signedIn]);

  const loadProjects = useCallback(async () => {
    try {
      const { projects: all } = await api.listProjects();
      setProjects(all);
      setListError(null);
      const active = all.filter((p) => p.status === ProjectStatus.ACTIVE);
      // Start on the caller's own project, else the first active one, else the first of any
      // (all archived), else none (a brand-new company). Only when nothing is chosen yet, so a
      // re-read never moves the manager's selection; the selector and the list always agree.
      // The home project the page started on counts as chosen only when it is an active project of the list.
      const chosen = projectIdRef.current;
      if (userChose.current || (chosen !== '' && active.some((p) => p.id === chosen))) return;
      const next = active.find((p) => p.id === homeProjectId)?.id ?? active[0]?.id ?? all[0]?.id ?? '';
      if (next === chosen) return;
      // The users read for the replaced project must not sit under the new project's name.
      setData(null);
      setProjectId(next);
    } catch (error) {
      setListError(forError(error));
    }
  }, [api, forError, homeProjectId]);

  // The session may arrive after the first render (the boot-time restore): the home project is the start then, until
  // the list has answered (after that the list's rule above has chosen).
  const listArrived = projects !== null;
  useEffect(() => {
    if (!signedIn || !homeProjectId || listArrived) return;
    setProjectId((chosen) => (userChose.current || chosen !== '' ? chosen : homeProjectId));
  }, [signedIn, homeProjectId, listArrived]);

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
      setUsersError(null);
    } catch (error) {
      if (ticket === latest.current) setUsersError({ projectId, message: forError(error) });
    }
  }, [api, forError, projectId]);

  // Asked for as soon as a project is known, the list's answer or not; with no home project the list chooses it.
  const projectsLoaded = projects !== null;
  const started = projectsLoaded || projectId !== '';
  useEffect(() => { if (signedIn && started) void loadUsers(); }, [signedIn, started, loadUsers]);

  if (!session) return null;

  const canManage = session.user.role === Role.MANAGEMENT;
  const seats = data?.seats ?? null;
  const seatsFull = seats !== null && seats.used >= seats.total;
  const selected = projects?.find((p) => p.id === projectId);
  // The first fetch is in flight: the list says so, and its region is busy (an error ends it too).
  const confirmedUsersError = usersError && projects !== null && (usersError.projectId === '' || projects.some((p) => p.id === usersError.projectId)) ? usersError.message : null;
  const loadError = listError ?? confirmedUsersError;
  // The users are shown with the list of projects (their rows name them), so both are waited for.
  const loading = (data === null || projects === null) && loadError === null;

  function closePasswordDialog() {
    // In this order, and synchronously: focus() on an element inside an inert subtree is ignored,
    // so inert must be lifted before focus is handed back, whatever order effects would run in.
    pageRef.current?.removeAttribute('inert');
    // The dialog is a native modal: while it is in the top layer the page behind it cannot take focus, so
    // it must be gone (flushed out of the tree) before focus is handed back.
    flushSync(() => setIssued(null));
    openerRef.current?.focus();
    openerRef.current = null;
  }

  /** R8: a new temporary password for another user, shown once in the same dialog as after creating one. */
  async function resetPassword(target: User) {
    setResetting(null);
    setActionError(null);
    setReauthName(null);
    setBusyId(target.id);
    try {
      const { temporaryPassword } = await api.resetUserPassword(target.id);
      // Focus goes back to the row's reset button when the password dialog closes.
      openerRef.current = resetOpenerRef.current;
      setIssued({ name: target.name, password: temporaryPassword });
    } catch (error) {
      setActionError(forError(error));
    } finally {
      setBusyId(null);
    }
  }

  /** M14 (O1, D-110): clears another user's lost authenticator; they are signed out everywhere, the password kept. */
  async function resetMfa(target: User) {
    const opener = resetOpenerRef.current;
    setResettingMfa(null);
    setActionError(null);
    setReauthName(null);
    setMfaResetName(null);
    setBusyId(target.id);
    try {
      await api.resetUserMfa(target.id);
      flushSync(() => setMfaResetName(target.name));
      await loadUsers();
      mfaResetDoneRef.current?.focus();
    } catch (error) {
      setActionError(forError(error));
      // Already off (reset elsewhere, or turned off by its owner): the list is out of date.
      if (error instanceof ApiError && error.code === ERROR_CODES.MFA_NOT_ENROLLED) {
        await loadUsers();
        // The row's button is gone with the re-read: focus goes to the error that says why.
        actionErrorRef.current?.focus();
      } else {
        opener?.focus();
      }
    } finally {
      setBusyId(null);
    }
  }

  function chooseProject(id: string) {
    // The previous project's users and seats must not sit under the new project's name,
    // whether the new answer is slow or never arrives: seatsFull is computed from them.
    setData(null);
    setReauthName(null);
    setMfaResetName(null);
    setActionError(null);
    setUsersError(null);
    userChose.current = true;
    setProjectId(id);
  }

  async function retry() {
    setListError(null);
    setUsersError(null);
    await (projects === null ? loadProjects() : loadUsers());
  }

  /** Runs one change to one user, then re-reads the list so the seat count is the server's. */
  async function act(target: User, run: () => Promise<{ reauthRequired: boolean }>): Promise<boolean> {
    setActionError(null);
    setReauthName(null);
    setBusyId(target.id);
    try {
      const result = await run();
      if (result.reauthRequired) setReauthName(target.name);
      await loadUsers();
      return true;
    } catch (error) {
      setActionError(forError(error));
      if (error instanceof ApiError && error.code === ERROR_CODES.SEAT_LIMIT) await loadUsers();
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <AppShell>
        <div ref={pageRef}>
        <Page width="data" busy={loading}>
          <PageHeader title={t('settings:users.title')} />
          {/* T-09e: a STORES_MANAGER reads the list; every write is MANAGEMENT's (users.controller.ts), so say so. */}
          {!canManage && <p role="note" className="text-sm text-ink-muted">{t('settings:users.viewOnly')}</p>}

          {loadError && (
            <div className="space-y-2">
              <Alert>{loadError}</Alert>
              <RetryButton onRetry={() => retry()} />
            </div>
          )}
          {actionError && <div ref={actionErrorRef} tabIndex={-1}><Alert>{actionError}</Alert></div>}
          {canManage && <ReadOnlyReason kind="users" />}
          {mfaResetName && (
            <p ref={mfaResetDoneRef} tabIndex={-1} role="status" className="animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">
              {isolateName(t, 'settings:users.mfaReset.done', mfaResetName)}
            </p>
          )}
          {reauthName && (
            <p role="status" className="animate-settle rounded-control bg-warning-50 px-4 py-3 text-md text-warning-700">
              {isolateName(t, 'settings:users.reauthNotice', reauthName)}
            </p>
          )}

          {loading && <LoadingStatus />}
          {projects && ((projects.length > 0) || data) && (
            <Card className="space-y-3">
              {projects && projects.length > 0 && (
                <div className="max-w-xs">
                  <SelectField
                    id="users-project"
                    label={t('settings:users.projectLabel')}
                    value={projectId}
                    onChange={(event) => chooseProject(event.target.value)}
                  >
                    {/* Archived data stays readable (section 5.5), so an archived project stays selectable, marked. */}
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.status === ProjectStatus.ARCHIVED ? `${p.name} (${t('settings:projects.archived')})` : p.name}
                      </option>
                    ))}
                  </SelectField>
                </div>
              )}

              {data && (seats ? (
                <p className="text-sm font-semibold text-ink">
                  {/* `count` picks the plural form (Arabic has six); the digits shown are formatted separately. */}
                  {t('settings:users.seats', { count: seats.total, used: formatInt(seats.used, locale), total: formatInt(seats.total, locale) })}
                </p>
              ) : (
                // seats null is not a failure: no project exists to count seats in yet.
                <p className="text-sm text-ink-muted">{t('settings:users.seatsNone')}</p>
              ))}
            </Card>
          )}

          {projects && data && (
            <Card title={t('settings:users.listLabel')}>
              {data.users.length === 0 ? (
                <EmptyState title={t('settings:users.empty')} />
              ) : (
                <ul aria-label={t('settings:users.listLabel')} className="-mx-5 -mb-5 divide-y divide-slate-200 border-t border-slate-200 sm:-mx-7 sm:-mb-7">
                  {data.users.map((u) => (
                    <UserRow
                      key={u.id}
                      user={u}
                      projects={projects ?? []}
                      // POST/PATCH /users are MANAGEMENT-only, and the API refuses changing yourself.
                      canManage={canManage && u.id !== session.user.id}
                      fallbackProjectId={projectId}
                      // O6 (D-109): MANAGEMENT only; a STORES_MANAGER keeps the plain list.
                      showLastSignIn={canManage}
                      busy={busyId === u.id}
                      onUpdate={(target, changes: UserChanges) => act(target, () => api.updateUser(target.id, changes))}
                      onAskDeactivate={setDeactivating}
                      onReactivate={(target) => act(target, () => api.reactivateUser(target.id))}
                      onResetPassword={(target) => {
                        resetOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                        setResetting(target);
                      }}
                      onResetMfa={(target) => {
                        resetOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                        setResettingMfa(target);
                      }}
                    />
                  ))}
                </ul>
              )}
            </Card>
          )}

          {/* Nowhere to put a user in an archived project: the server refuses writes to it. */}
          {canManage && projects && data && selected && selected.status === ProjectStatus.ACTIVE && (
            <Card tour="add">
              <AddUserForm
                projectId={selected.id}
                projectName={selected.name}
                seatsFull={seatsFull}
                onCreated={async ({ name, password, invited, opener }) => {
                  openerRef.current = opener;
                  setIssued({ name, password, invited });
                  await loadUsers();
                }}
                onSeatLimit={loadUsers}
              />
            </Card>
          )}
        </Page>
        </div>
      </AppShell>

      {resetting && (
        <ConfirmDialog
          title={t('settings:users.reset.title', { name: resetting.name })}
          body={t('settings:users.reset.body')}
          confirm={t('settings:users.reset.confirm')}
          onCancel={() => setResetting(null)}
          onConfirm={() => void resetPassword(resetting)}
        />
      )}
      {deactivating && (
        <ConfirmDialog
          title={t('settings:users.deactivateConfirm.title', { name: deactivating.name, interpolation: { escapeValue: false } })}
          body={t('settings:users.deactivateConfirm.body')}
          confirm={t('settings:users.deactivateConfirm.confirm')}
          confirmVariant="danger"
          busy={busyId === deactivating.id}
          onCancel={() => setDeactivating(null)}
          onConfirm={() => void act(deactivating, () => api.deactivateUser(deactivating.id)).then(() => setDeactivating(null))}
        />
      )}
      {resettingMfa && (
        <ConfirmDialog
          title={t('settings:users.mfaReset.title', { name: resettingMfa.name })}
          body={t('settings:users.mfaReset.body')}
          confirm={t('settings:users.mfaReset.confirm')}
          onCancel={() => setResettingMfa(null)}
          onConfirm={() => void resetMfa(resettingMfa)}
        />
      )}
      {issued && (
        <TemporaryPasswordDialog userName={issued.name} password={issued.password} invited={issued.invited ?? false} onDone={closePasswordDialog} />
      )}
    </>
  );
}
