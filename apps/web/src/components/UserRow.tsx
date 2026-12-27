import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Ellipsis } from 'lucide-react';
import { ProjectStatus, type LocaleValue, type RoleValue, Role, updateUserSchema } from '@raseed/shared';
import type { Project, User } from '../api/queries';
import { useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { formatInstant } from './relativeTime';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { useFormErrors } from './ui/formValidation';
import { Input } from './ui/Input';
import { SelectField } from './ui/SelectField';
import { useToast } from './ui/LiveAnnouncer';

/** An action: a row of the list on a phone, a button in the user's own row from `sm` up. */
const ACTION = 'min-h-12 !rounded-control text-start sm:min-h-11 sm:!rounded-full sm:text-center';

const ROLES = Object.values(Role) as RoleValue[];

/** M16 Task 5 (Ruling M16-h): `email` and `phone` correct the user's contact; sent only when changed. */
export interface UserChanges { role?: RoleValue; homeProjectId?: string; email?: string; phone?: string }

interface Draft { role: RoleValue; homeProjectId: string; email: string; phone: string }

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
  /** Asks to deactivate this user (the page confirms first, saying what happens). */
  onAskDeactivate: (user: User) => void;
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
export function UserRow({ user, projects, canManage, fallbackProjectId, busy, onUpdate, onAskDeactivate, onReactivate, onResetPassword, onResetMfa, showLastSignIn = false }: Props) {
  const { t } = useTranslation(['settings', 'common']);
  const { forIssues } = useErrorText();
  const [draft, setDraft] = useState<Draft | null>(null);
  /** On a phone the actions wait behind one button; from `sm` up they are always in the row. */
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const { t: tc } = useTranslation('common');
  // A blank contact field is not sent: a correction replaces a contact, it never removes one (the API refuses null).
  const parseDraft = (from: Draft) => {
    const email = from.email.trim();
    const phone = from.phone.trim();
    return updateUserSchema.safeParse({
      ...(from.role !== user.role ? { role: from.role } : {}),
      ...(from.homeProjectId !== user.homeProjectId ? { homeProjectId: from.homeProjectId } : {}),
      ...(email && email !== user.email ? { email } : {}),
      ...(phone && phone !== user.phone ? { phone } : {}),
    });
  };
  const { errors: fieldErrors, refuse, clear, formProps } = useFormErrors(() => {
    const parsed = draft ? parseDraft(draft) : null;
    return !parsed || parsed.success ? {} : forIssues(parsed.error.issues);
  });

  function close() {
    setDraft(null);
    clear();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const parsed = parseDraft(draft);
    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), event.currentTarget);
      return;
    }
    clear();
    // Normalised by the schema (a re-cased email, a spaced phone): what equals the stored value is no change.
    const changes: UserChanges = { ...parsed.data };
    if (changes.email === user.email) delete changes.email;
    if (changes.phone === user.phone) delete changes.phone;
    if (Object.keys(changes).length === 0 || (await onUpdate(user, changes))) {
      if (Object.keys(changes).length > 0) toast(tc('toast.saved'));
      close();
    }
  }

  async function act(run: (u: User) => Promise<boolean>) {
    if (await run(user)) close();
  }

  // Never offer a move into an archived project (the server refuses it), but keep the
  // user's current project listed so the select shows what is true.
  const moveTargets = projects.filter((p) => p.status === ProjectStatus.ACTIVE || p.id === draft?.homeProjectId);
  const contact = user.email ?? user.phone;
  // M17 (M17-i): the API refuses a contact, a name or access for a de-identified user (USER_DE_IDENTIFIED), so neither
  // the contact fields nor Reactivate are offered. A role or project change stays.
  const deIdentified = user.deIdentified === true;

  return (
    <li className="space-y-3 px-5 py-4 sm:px-7">
      <div className="flex flex-wrap items-start gap-3 sm:items-center">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <bdi className="font-semibold text-ink">{user.name}</bdi>
            {!user.active && (
              <Badge tone="neutral">{t('settings:users.inactive')}</Badge>
            )}
          </div>
          <p className="text-sm text-ink-muted">
            {t(`settings:users.roles.${user.role}`)}
            {contact && <><span className="hidden sm:inline"> · </span><span className="block break-words sm:inline"><bdi>{contact}</bdi></span></>}
          </p>
          {showLastSignIn && <LastSignIn user={user} />}
        </div>
        {canManage && !draft && (
          <>
            <button
              ref={menuButton}
              type="button"
              aria-expanded={menu}
              aria-controls={`actions-${user.id}`}
              aria-label={t('settings:users.actionsFor', { name: user.name })}
              onClick={() => setMenu((now) => !now)}
              className="-me-2 -mt-2 flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-muted transition duration-150 hover:bg-slate-100 active:scale-95 aria-expanded:bg-slate-100 sm:hidden"
            >
              <Ellipsis aria-hidden className="h-5 w-5" />
            </button>
            {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- it only hears Escape from the buttons inside it */}
            <div
              id={`actions-${user.id}`}
              onKeyDown={(event) => {
                if (event.key !== 'Escape' || !menu) return;
                setMenu(false);
                menuButton.current?.focus();
              }}
              className={`${menu ? 'flex animate-settle' : 'hidden'} basis-full flex-col divide-y divide-slate-200 rounded-control border border-slate-200 sm:flex sm:basis-auto sm:flex-row sm:flex-wrap sm:gap-1 sm:divide-y-0 sm:border-0`}
            >
              <Button
                variant="ghost"
                writes
                className={ACTION}
                disabled={busy}
                aria-label={t('settings:users.editFor', { name: user.name })}
                onClick={() => {
                  setMenu(false);
                  setDraft({ role: user.role, homeProjectId: user.homeProjectId ?? fallbackProjectId, email: user.email ?? '', phone: user.phone ?? '' });
                }}
              >
                {t('settings:users.edit')}
              </Button>
              {/* A de-identified user has no password to reset (409 USER_DE_IDENTIFIED). */}
              {!deIdentified && (
                <Button
                  variant="ghost"
                  writes
                  className={ACTION}
                  disabled={busy}
                  aria-label={t('settings:users.resetPasswordFor', { name: user.name })}
                  onClick={() => onResetPassword(user)}
                >
                  {t('settings:users.reset.action')}
                </Button>
              )}
              {onResetMfa && user.mfaEnrolled === true && (
                <Button
                  variant="ghost"
                  writes
                  className={ACTION}
                  disabled={busy}
                  aria-label={t('settings:users.mfaReset.actionFor', { name: user.name })}
                  onClick={() => onResetMfa(user)}
                >
                  {t('settings:users.mfaReset.action')}
                </Button>
              )}
              {user.active ? (
                // Not `writes`: it only frees a seat, so a read-only company may do it (D-233), as it may archive.
                <Button
                  variant="ghost"
                  className={`${ACTION} !text-danger-700`}
                  disabled={busy}
                  aria-label={t('settings:users.deactivateFor', { name: user.name })}
                  onClick={() => onAskDeactivate(user)}
                >
                  {t('settings:users.deactivate')}
                </Button>
              ) : !deIdentified && (
                <Button
                  variant="ghost"
                  writes
                  className={ACTION}
                  loading={busy}
                  aria-label={t('settings:users.reactivateFor', { name: user.name })}
                  onClick={() => void act(onReactivate)}
                >
                  {t('settings:users.reactivate')}
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      {draft && (
        <form onSubmit={(event) => void save(event)} {...formProps} noValidate className="max-w-md space-y-3">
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
          {/* An email address and a phone number read LTR whatever the page language, as in AddUserForm. */}
          {!deIdentified && (
            <>
              <Field id={`email-${user.id}`} label={t('settings:users.editEmail', { name: user.name })} hint={t('settings:users.editContactHint')} error={fieldErrors['email']}>
                <Input
                  name="email" type="email" ltr value={draft.email} autoComplete="off" autoCapitalize="none"
                  onChange={(event) => setDraft({ ...draft, email: event.target.value })}
                />
              </Field>
              <Field id={`phone-${user.id}`} label={t('settings:users.editPhone', { name: user.name })} error={fieldErrors['phone']}>
                <Input
                  name="phone" type="tel" ltr value={draft.phone} autoComplete="off"
                  onChange={(event) => setDraft({ ...draft, phone: event.target.value })}
                />
              </Field>
            </>
          )}
          <div className="flex gap-2">
            <Button type="submit" writes className="min-h-11" loading={busy}>
              {t('common:actions.save')}
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={close}>
              {t('common:actions.cancel')}
            </Button>
          </div>
        </form>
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
