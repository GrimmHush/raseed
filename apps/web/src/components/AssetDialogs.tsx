import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AssetCondition,
  assignAssetSchema,
  dayInZone,
  ERROR_CODES,
  formatInt,
  ProjectStatus,
  returnAssetSchema,
  type AssetConditionValue,
  type LocaleValue,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Project } from '../api/queries';
import { useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { instantFor } from './movementBody';
import { westernDigits } from './westernDigits';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Input } from './ui/Input';
import { SelectField } from './ui/SelectField';

/**
 * The native modal shell both asset dialogs share (the VoidDialog pattern): showModal in an effect and
 * no close() in its cleanup, because unmounting removes the element and a close() there would fire
 * `close` after StrictMode re-opens it. Mounted only while wanted, so each opening starts empty.
 */
function Modal({ titleId, title, onClose, onSubmit, children, confirm, saving }: {
  titleId: string;
  title: string;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
  confirm: string;
  saving: boolean;
}) {
  const { t } = useTranslation('common');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-slate-200 p-0 text-start shadow-xl backdrop:bg-slate-900/40"
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4 p-5">
        <h2 id={titleId} className="text-lg font-bold text-slate-900">{title}</h2>
        {children}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={() => ref.current?.close()}>{t('actions.cancel')}</Button>
          <Button type="submit" loading={saving} className="min-h-11">{confirm}</Button>
        </div>
      </form>
    </dialog>
  );
}

/** Assigns units of one asset to a project and/or a person. The shared schema decides what is valid; availability is the server's. */
export function AssignDialog({ assetId, assetName, projects, onClose, onDone }: {
  assetId: string;
  assetName: string;
  projects: Project[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation('assets');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const timeZone = useCompanyTimeZone();
  const { forError, forIssues } = useErrorText();
  const today = dayInZone(new Date(), timeZone);
  const [qty, setQty] = useState('1');
  const [projectId, setProjectId] = useState('');
  const [person, setPerson] = useState('');
  const [issued, setIssued] = useState(today);
  const [expected, setExpected] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const text = westernDigits(qty).trim();
    const parsed = assignAssetSchema.safeParse({
      qty: /^\d+$/.test(text) ? Number(text) : Number.NaN,
      ...(projectId ? { projectId } : {}),
      ...(person.trim() ? { personName: person.trim() } : {}),
      issuedAt: instantFor(issued, new Date(), timeZone),
      ...(expected ? { expectedReturn: expected } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
    if (!parsed.success) {
      const found = forIssues(parsed.error.issues);
      // The "project or person" refine is raised on projectId; it belongs to both controls.
      if (parsed.error.issues.some((i) => i.path[0] === 'projectId' && i.code === 'custom')) found.projectId = t('assign.needsTarget');
      setErrors(found);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await api.assignAsset(assetId, parsed.data);
      onDone();
    } catch (error) {
      const available = error instanceof ApiError ? error.details?.available : undefined;
      setFailure(
        error instanceof ApiError && error.code === ERROR_CODES.ASSET_INSUFFICIENT_QTY && typeof available === 'number'
          ? `${forError(error)} ${t('assign.insufficient', { available: formatInt(available, locale) })}`
          : forError(error),
      );
      setSaving(false);
    }
  }

  const active = projects.filter((p) => p.status === ProjectStatus.ACTIVE);
  return (
    <Modal titleId="assign-title" title={t('assign.title', { name: assetName })} onClose={onClose} onSubmit={(e) => void submit(e)} confirm={t('assign.confirm')} saving={saving}>
      {failure && <Alert>{failure}</Alert>}
      <Field id="assign-qty" label={t('assign.qty')} error={errors.qty ? t('assign.invalid') : undefined}>
        <Input ltr className="min-h-11" inputMode="numeric" value={qty} onChange={(e) => setQty(westernDigits(e.target.value))} />
      </Field>
      <SelectField id="assign-project" label={t('assign.project')} className="min-h-11" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
        <option value="">{t('assign.noProject')}</option>
        {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </SelectField>
      <Field id="assign-person" label={t('assign.person')} error={errors.projectId}>
        <Input className="min-h-11" value={person} onChange={(e) => setPerson(e.target.value)} />
      </Field>
      <Field id="assign-issued" label={t('assign.issuedAt')} error={errors.issuedAt ? t('assign.invalid') : undefined}>
        <Input ltr type="date" className="min-h-11" value={issued} max={today} onChange={(e) => setIssued(e.target.value)} />
      </Field>
      <Field id="assign-expected" label={t('assign.expectedReturn')} error={errors.expectedReturn ? t('assign.invalid') : undefined}>
        <Input ltr type="date" className="min-h-11" value={expected} onChange={(e) => setExpected(e.target.value)} />
      </Field>
      <Field id="assign-notes" label={t('assign.notes')} error={errors.notes ? t('assign.invalid') : undefined}>
        <Input className="min-h-11" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </Modal>
  );
}

/** Returns one whole assignment with the condition it came back in (D-028: LOST never comes back to available). */
export function ReturnDialog({ assignmentId, qty, onClose, onDone }: {
  assignmentId: string;
  qty: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation('assets');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const timeZone = useCompanyTimeZone();
  const { forError, forIssues } = useErrorText();
  const today = dayInZone(new Date(), timeZone);
  const [condition, setCondition] = useState<AssetConditionValue>(AssetCondition.GOOD);
  const [returned, setReturned] = useState(today);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const parsed = returnAssetSchema.safeParse({
      condition,
      returnedAt: instantFor(returned, new Date(), timeZone),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
    if (!parsed.success) {
      setErrors(forIssues(parsed.error.issues));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await api.returnAssignment(assignmentId, parsed.data);
      onDone();
    } catch (error) {
      setFailure(forError(error));
      setSaving(false);
    }
  }

  return (
    <Modal titleId="return-title" title={t('return.title', { qty: formatInt(qty, locale) })} onClose={onClose} onSubmit={(e) => void submit(e)} confirm={t('return.confirm')} saving={saving}>
      {failure && <Alert>{failure}</Alert>}
      <SelectField id="return-condition" label={t('return.condition')} className="min-h-11" value={condition} onChange={(e) => setCondition(e.target.value as AssetConditionValue)}>
        {Object.values(AssetCondition).map((c) => <option key={c} value={c}>{t(`conditions.${c}`)}</option>)}
      </SelectField>
      <Field id="return-date" label={t('return.returnedAt')} error={errors.returnedAt ? t('return.invalid') : undefined}>
        <Input ltr type="date" className="min-h-11" value={returned} max={today} onChange={(e) => setReturned(e.target.value)} />
      </Field>
      <Field id="return-notes" label={t('return.notes')} error={errors.notes ? t('return.invalid') : undefined}>
        <Input className="min-h-11" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </Modal>
  );
}
