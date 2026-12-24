import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { createUserSchema, ERROR_CODES, Role, type RoleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { isolateName } from './isolateName';
import { ReadOnlyReason } from './ReadOnlyReason';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Input } from './ui/Input';
import { useFormErrors } from './ui/formValidation';
import { SelectField } from './ui/SelectField';

const ROLES = Object.values(Role) as RoleValue[];

interface Props {
  projectId: string;
  projectName: string;
  /** The server's figures say every seat in this project is taken (HANDOVER section 5.2). */
  seatsFull: boolean;
  /**
   * Receives the one-time password. The form keeps no copy of it. `opener` is the element
   * that had focus when the form was submitted, for the caller to hand focus back to.
   */
  /** `invited`: the API emailed the new user a set-password link (M27, D-198). */
  onCreated: (issued: { name: string; password: string; invited: boolean; opener: HTMLElement | null }) => void | Promise<void>;
  /** The page's idea of the seats was stale; the caller should re-read them. */
  onSeatLimit: () => void | Promise<void>;
}

export function AddUserForm({ projectId, projectName, seatsFull, onCreated, onSeatLimit }: Props) {
  const { t } = useTranslation('settings');
  const api = useApi();
  const { forError, forIssues } = useErrorText();
  const { session } = useAuth();
  // Billing is management's alone (HANDOVER 4): only they are sent there to buy a seat.
  const canBuy = session?.user.role === Role.MANAGEMENT;

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<RoleValue>(Role.STOREKEEPER);
  const parseForm = () => createUserSchema.safeParse({
    name,
    email: email.trim() || undefined,
    phone: phone.trim() || undefined,
    role,
    homeProjectId: projectId,
  });
  const { errors: fieldErrors, refuse, clear, formProps } = useFormErrors(() => {
    const parsed = parseForm();
    return parsed.success ? {} : forIssues(parsed.error.issues);
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    // Taken now: once the request is in flight the submit button is disabled and no longer holds focus.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const parsed = parseForm();
    if (!parsed.success) {
      refuse(forIssues(parsed.error.issues), event.currentTarget);
      return;
    }
    clear();
    setSaving(true);
    try {
      const created = await api.createUser(parsed.data);
      setName('');
      setEmail('');
      setPhone('');
      setRole(Role.STOREKEEPER);
      await onCreated({ name: created.user.name, password: created.temporaryPassword, invited: created.invited, opener });
    } catch (caught) {
      setError(forError(caught));
      if (caught instanceof ApiError && caught.code === ERROR_CODES.SEAT_LIMIT) await onSeatLimit();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} {...formProps} noValidate className="max-w-md space-y-3">
      {error && <Alert>{error}</Alert>}
      <p className="text-sm text-ink-muted">{isolateName(t, 'users.joins', projectName)}</p>
      {/* A standing fact, not an event: a plain note, so it is not announced as an alert on every load. */}
      {seatsFull && (
        <p className="text-sm font-medium text-warning-700">
          {t('users.seatsFull')}
          {canBuy && (
            <>
              {' '}
              <Link to="/settings/billing" className="font-semibold text-brand-700 underline">{t('users.seatsUpgrade')}</Link>
            </>
          )}
        </p>
      )}
      <Field id="user-name" label={t('users.nameLabel')} error={fieldErrors['name']} required>
        <Input name="name" value={name} disabled={seatsFull} autoComplete="off" onChange={(event) => setName(event.target.value)} />
      </Field>
      {/* An email address and a phone number read LTR whatever the page language. */}
      {/* M27 fix wave (D-198 ruling 24): the set-password link goes to this address, unverified; say so before saving. */}
      <Field id="user-email" label={t('users.emailLabel')} hint={t('users.emailInviteHint')} error={fieldErrors['email']}>
        <Input
          name="email" type="email" ltr value={email} disabled={seatsFull} autoComplete="off" autoCapitalize="none"
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <Field id="user-phone" label={t('users.phoneLabel')} error={fieldErrors['phone']}>
        <Input
          name="phone" type="tel" ltr value={phone} disabled={seatsFull} autoComplete="off"
          onChange={(event) => setPhone(event.target.value)}
        />
      </Field>
      <SelectField
        id="user-role"
        label={t('users.roleLabel')}
        value={role}
        disabled={seatsFull}
        onChange={(event) => setRole(event.target.value as RoleValue)}
      >
        {ROLES.map((r) => <option key={r} value={r}>{t(`users.roles.${r}`)}</option>)}
      </SelectField>
      <ReadOnlyReason />
      <Button type="submit" writes loading={saving} disabled={seatsFull} className="min-h-11">{t('users.add')}</Button>
    </form>
  );
}
