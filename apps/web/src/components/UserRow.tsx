import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ProjectStatus, type LocaleValue, type RoleValue, Role } from '@raseed/shared';
import type { Project, User } from '../api/queries';
import { useCompanyTimeZone } from '../auth/AuthProvider';
import { formatInstant } from './relativeTime';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { SelectField } from './ui/SelectField';

const ROLES = Object.values(Role) as RoleValue[];

export interface UserChanges { role?: RoleValue; homeProjectId?: string }

interface Props {
  user: User;
  projects: Project[];
  /** MANAGEMENT only, and never the caller's own row (the API refuses changing yourself). */
  canManage: boolean;
  /** The project to offer when the user has none recorded. */
  fallbackProjectId: string;
  busy: boolean;
  /** Each resolves true when the change was made, false when it was refused. */
  onUpdate: (user: User, changes: UserChanges) => Promise<boolean>;
  onDeactivate: (user: User) => Promise<boolean>;
  onReactivate: (user: User) => Promise<boolean>;
  /** M8 Task 10 (R8): asks for a temporary password for this user (the page confirms first). */
  onResetPassword: (user: User) => void;
  /**
   * M14 (O1, D-110): asks to reset this user's two-step sign-in (the page confirms first). Offered only when the API
   * says it is on (`mfaEnrolled`, sent to MANAGEMENT only), and, as every control here, never on one's own row.
   */
  onResetMfa?: (user: User) => void;
  /** O6 (D-109): MANAGEMENT only, the last sign-in's time, device and IP (the API sends them to MANAGEMENT only). */
  showLastSignIn?: boolean;
}

/** One user: name, role, contact, and for MANAGEMENT the edit / deactivate / reactivate controls. */
export function UserRow({ user, projects, canManage, fallbackProjectId, busy, onUpdate, onDeactivate, onReactivate, onResetPassword, onResetMfa, showLastSignIn = false }: Props) {
  const { t } = useTranslation(['settings', 'common']);
  const [draft, setDraft] = useState<{ role: RoleValue; homeProjectId: string } | null>(null);

  async function save() {
    if (!draft) return;
    const changes: UserChanges = {
      ...(draft.role !== user.role ? { role: draft.role } : {}),
      ...(draft.homeProjectId !== user.homeProjectId ? { homeProjectId: draft.homeProjectId } : {}),
    };
    if (Object.keys(changes).length === 0 || (await onUpdate(user, changes))) setDraft(null);
  }

  async function act(run: (u: User) => Promise<boolean>) {
    if (await run(user)) setDraft(null);
  }

  // Never offer a move into an archived project (the server refuses it), but keep the
  // user's current project listed so the select shows what is true.
  const moveTargets = projects.filter((p) => p.status === ProjectStatus.ACTIVE || p.id === draft?.homeProjectId);
  const contact = user.email ?? user.phone;

  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <bdi className="font-semibold text-ink">{user.name}</bdi>
            {!user.active && (
              <Badge tone="neutral">{t('settings:users.inactive')}</Badge>
            )}
          </div>
          <p className="text-sm text-ink-muted">
            {t(`settings:users.roles.${user.role}`)}
            {contact && <> · <bdi>{contact}</bdi></>}
          </p>
          {showLastSignIn && <LastSignIn user={user} />}
        </div>
        {canManage && !draft && (
          <div className="flex flex-wrap gap-1">
            <Button
              variant="ghost"
              writes
              className="min-h-11"
              disabled={busy}
              aria-label={t('settings:users.editFor', { name: user.name })}
              onClick={() => setDraft({ role: user.role, homeProjectId: user.homeProjectId ?? fallbackProjectId })}
            >
              {t('settings:users.edit')}
            </Button>
            {user.active ? (
              <Button
                variant="ghost"
                writes
                className="min-h-11"
                disabled={busy}
                aria-label={t('settings:users.deactivateFor', { name: user.name })}
                onClick={() => void act(onDeactivate)}
              >
                {t('settings:users.deactivate')}
              </Button>
            ) : (
              <Button
                variant="ghost"
                writes
                className="min-h-11"
                disabled={busy}
                aria-label={t('settings:users.reactivateFor', { name: user.name })}
                onClick={() => void act(onReactivate)}
              >
                {t('settings:users.reactivate')}
              </Button>
            )}
            <Button
              variant="ghost"
              writes
              className="min-h-11"
              disabled={busy}
              aria-label={t('settings:users.resetPasswordFor', { name: user.name })}
              onClick={() => onResetPassword(user)}
            >
              {t('settings:users.reset.action')}
            </Button>
            {onResetMfa && user.mfaEnrolled === true && (
              <Button
                variant="ghost"
                writes
                className="min-h-11"
                disabled={busy}
                aria-label={t('settings:users.mfaReset.actionFor', { name: user.name })}
                onClick={() => onResetMfa(user)}
              >
                {t('settings:users.mfaReset.action')}
              </Button>
            )}
          </div>
        )}
      </div>

      {draft && (
        <div className="max-w-md space-y-3">
          <SelectField
            id={`role-${user.id}`}
            label={t('settings:users.editRole', { name: user.name })}
            value={draft.role}
            onChange={(event) => setDraft({ ...draft, role: event.target.value as RoleValue })}
          >
            {ROLES.map((r) => <option key={r} value={r}>{t(`settings:users.roles.${r}`)}</option>)}
          </SelectField>
          <SelectField
            id={`project-${user.id}`}
            label={t('settings:users.editProject', { name: user.name })}
            hint={t('settings:users.editHint')}
            value={draft.homeProjectId}
            onChange={(event) => setDraft({ ...draft, homeProjectId: event.target.value })}
          >
            {moveTargets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>
          <div className="flex gap-2">
            <Button writes className="min-h-11" loading={busy} onClick={() => void save()}>
              {t('common:actions.save')}
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={() => setDraft(null)}>
              {t('common:actions.cancel')}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * O2/O6 (D-109): when and from what the user last signed in, in the company's zone (D-024) with Western digits.
 * The device label and IP come from the API as data and are isolated, so they cannot reorder an Arabic line. The
 * short device id tells two devices with the same label apart.
 */
function LastSignIn({ user }: { user: User }) {
  const { t, i18n } = useTranslation('settings');
  const timeZone = useCompanyTimeZone();
  if (!user.lastLoginAt) {
    return <p data-testid="last-sign-in" className="text-xs text-ink-muted">{t('users.lastSignIn.never')}</p>;
  }
  const when = formatInstant(Date.parse(user.lastLoginAt), timeZone, i18n.language as LocaleValue);
  return (
    <p data-testid="last-sign-in" className="text-xs text-ink-muted">
      {t('users.lastSignIn.label')} <bdi>{when}</bdi>
      {user.lastLoginDevice && <> · <bdi>{user.lastLoginDevice}</bdi></>}
      {user.lastLoginIp && <> · <bdi>{user.lastLoginIp}</bdi></>}
      {user.lastLoginDeviceId && <> · {t('users.lastSignIn.deviceId', { id: user.lastLoginDeviceId.slice(0, 8) })}</>}
    </p>
  );
}
