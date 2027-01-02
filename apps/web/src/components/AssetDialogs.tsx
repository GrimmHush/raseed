import { useEffect, useRef, useState, type FormEvent, type FormHTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ASSET_TOTAL_QTY_MAX,
  AssetCondition,
  assignAssetSchema,
  createAssetSchema,
  updateAssetSchema,
  dayInZone,
  ERROR_CODES,
  formatInt,
  ProjectStatus,
  returnAssetSchema,
  type AssetConditionValue,
  type LocaleValue,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Asset, type Project } from '../api/queries';
import { useCompanyTimeZone } from '../auth/AuthProvider';
import { newId } from '../auth/deviceId';
import { serverFields, useErrorText } from '../auth/formErrors';
import { useUnsavedChanges } from '../pwa/unsavedChanges';
import { ConfirmDialog } from './ConfirmDialog';
import { instantFor } from './movementBody';
import { ReadOnlyReason } from './ReadOnlyReason';
import { westernDigits } from './westernDigits';
import { Alert } from './ui/Alert';
import { Badge } from './ui/Badge';
import { Button } from './ui/Button';
import { CONTROL } from './ui/control';
import { Dialog } from './ui/Dialog';
import { Field } from './ui/Field';
import { useFormErrors } from './ui/formValidation';
import { Input } from './ui/Input';
import { useToast } from './ui/LiveAnnouncer';
import { SelectField } from './ui/SelectField';
import { FieldError } from './ui/FieldError';

/** The server may have done it: no answer came, or not its own. */
const noAnswer = (error: unknown) => !(error instanceof ApiError) || error.status === 0 || error.status >= 500;

/** Marks a deactivated asset: it still lists, reads and takes returns, but cannot be assigned. */
export function InactiveBadge() {
  const { t } = useTranslation('assets');
  return <Badge tone="neutral">{t('inactive')}</Badge>;
}

/**
 * The shell the asset dialogs share, on the common Dialog. Mounted only while wanted, so each opening starts empty. It stays
 * open while it is saved: a refusal has to be seen, with what was typed.
 */
export function Modal({ open = true, title, onClose, onSubmit, children, confirm, saving, failure, check }: {
  /** False while a question of its own stands in its place; what was typed is kept. */
  open?: boolean;
  title: string;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
  confirm: string;
  saving: boolean;
  /** Why it was not saved. Said beside the button that was pressed, which may be far below the start of the form. */
  failure: string | null;
  /** The form's blur and keystroke checks (useFormErrors' formProps). */
  check: Pick<FormHTMLAttributes<HTMLFormElement>, 'onChange' | 'onBlur'>;
}) {
  const { t } = useTranslation('common');
  // After its question the form goes on in the field the person was in; the dialog itself opens at its first one.
  const field = useRef<HTMLElement | null>(null);
  const left = useRef<HTMLElement | null>(null);
  useEffect(() => {
    // Opening has just put the focus, and `field` with it, on the first one: the field is the one noted as the form closed.
    if (open) left.current?.focus();
    else left.current = field.current;
  }, [open]);
  const foot = useRef<HTMLDivElement>(null);
  // It comes in above the button and may push it out of sight.
  useEffect(() => { if (failure) foot.current?.scrollIntoView?.({ block: 'nearest' }); }, [failure]);
  return (
    <Dialog open={open} onClose={saving ? () => undefined : onClose} title={title}>
      <form onSubmit={onSubmit} {...check} onFocus={(event) => { if (!(event.target instanceof HTMLButtonElement)) field.current = event.target; }} noValidate className="space-y-4">
        {children}
        <div ref={foot} className="space-y-4">
          {failure && <Alert>{failure}</Alert>}
          <ReadOnlyReason />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" className="min-h-11" disabled={saving} onClick={onClose}>{t('actions.cancel')}</Button>
            <Button type="submit" writes loading={saving} className="min-h-11">{confirm}</Button>
          </div>
        </div>
      </form>
    </Dialog>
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
  const toast = useToast();
  const { t: tc } = useTranslation('common');
  const timeZone = useCompanyTimeZone();
  const { forError, forIssues } = useErrorText();
  const today = dayInZone(new Date(), timeZone);
  const [qty, setQty] = useState('1');
  const [projectId, setProjectId] = useState('');
  const [person, setPerson] = useState('');
  const [issued, setIssued] = useState(today);
  const [expected, setExpected] = useState('');
  const [notes, setNotes] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const parseForm = () => {
    const text = westernDigits(qty).trim();
    const parsed = assignAssetSchema.safeParse({
      qty: /^\d+$/.test(text) ? Number(text) : Number.NaN,
      ...(projectId ? { projectId } : {}),
      ...(person.trim() ? { personName: person.trim() } : {}),
      issuedAt: instantFor(issued, new Date(), timeZone),
      ...(expected ? { expectedReturn: expected } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
    const found: Record<string, string> = parsed.success ? {} : forIssues(parsed.error.issues);
    // The "project or person" refine is raised on projectId; it belongs to both controls.
    if (parsed.error?.issues.some((i) => i.path[0] === 'projectId' && i.code === 'custom')) found.projectId = t('assign.needsTarget');
    return { parsed, found };
  };
  const { errors, refuse, clear, formProps } = useFormErrors(() => parseForm().found);
  // One id for each thing the form held when it was sent: the same again after a lost answer is the same assignment (D-246),
  // also when something else was tried and refused in between. What was changed is another one.
  const typed = [qty, projectId, person, issued, expected, notes].join('\0');
  const ids = useRef(new Map<string, string>());
  const [unsure, setUnsure] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const { parsed, found } = parseForm();
    if (!parsed.success) {
      refuse(found, event.currentTarget);
      return;
    }
    clear();
    setSaving(true);
    try {
      const clientCommandId = ids.current.get(typed) ?? newId();
      ids.current.set(typed, clientCommandId);
      await api.assignAsset(assetId, { ...parsed.data, clientCommandId });
      toast(tc('toast.saved'));
      onDone();
    } catch (error) {
      if (noAnswer(error)) setUnsure(true);
      // A server 422 naming the project or the person marks those fields, as the client-side refine does.
      const named = serverFields(error).map((f) => f.path.split('.')[0]);
      if (named.includes('projectId') || named.includes('personName')) {
        refuse({ projectId: t('assign.needsTarget') });
        setSaving(false);
        return;
      }
      const available = error instanceof ApiError ? error.details?.available : undefined;
      setFailure(
        error instanceof ApiError && error.code === ERROR_CODES.ASSET_INSUFFICIENT_QTY && typeof available === 'number'
          ? t('assign.insufficient', { count: available, available: formatInt(available, locale) })
          : forError(error),
      );
      setSaving(false);
    }
  }

  const active = projects.filter((p) => p.status === ProjectStatus.ACTIVE);
  return (
    <Modal title={t('assign.title', { name: assetName })} onClose={unsure ? onDone : onClose} onSubmit={(e) => void submit(e)} confirm={t('assign.confirm')} saving={saving} failure={failure} check={formProps}>
      <Field id="assign-qty" label={t('assign.qty')} required error={errors.qty}>
        <Input name="qty" ltr className="min-h-11" inputMode="numeric" value={qty} onChange={(e) => setQty(westernDigits(e.target.value))} />
      </Field>
      <SelectField id="assign-project" name="projectId" label={t('assign.project')} error={errors.projectId} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
        <option value="">{t('assign.noProject')}</option>
        {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </SelectField>
      <Field id="assign-person" label={t('assign.person')} error={errors.personName ?? errors.projectId}>
        <Input name="personName" className="min-h-11" value={person} onChange={(e) => setPerson(e.target.value)} />
      </Field>
      <Field id="assign-issued" label={t('assign.issuedAt')} required error={errors.issuedAt}>
        <Input name="issuedAt" ltr type="date" className="min-h-11" value={issued} max={today} onChange={(e) => setIssued(e.target.value)} />
      </Field>
      <Field id="assign-expected" label={t('assign.expectedReturn')} error={errors.expectedReturn}>
        <Input name="expectedReturn" ltr type="date" className="min-h-11" value={expected} onChange={(e) => setExpected(e.target.value)} />
      </Field>
      <Field id="assign-notes" label={t('assign.notes')} error={errors.notes}>
        <Input name="notes" className="min-h-11" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </Modal>
  );
}

/** Returns one whole assignment with the condition it came back in (D-028: LOST never comes back to available). */
export function ReturnDialog({ assignmentId, issuedAt, qty, onClose, onDone }: {
  assignmentId: string;
  /** When it was handed out: it cannot come back before that day (D-236). */
  issuedAt: string;
  qty: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation('assets');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const toast = useToast();
  const { t: tc } = useTranslation('common');
  const timeZone = useCompanyTimeZone();
  const { forError, forIssues } = useErrorText();
  const today = dayInZone(new Date(), timeZone);
  const issuedDay = dayInZone(issuedAt, timeZone);
  const [condition, setCondition] = useState<AssetConditionValue>(AssetCondition.GOOD);
  const [returned, setReturned] = useState(today);
  const [notes, setNotes] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const parseForm = () => returnAssetSchema.safeParse({
    condition,
    returnedAt: instantFor(returned, new Date(), timeZone),
    ...(notes.trim() ? { notes: notes.trim() } : {}),
  });
  const problems = (parsed: ReturnType<typeof parseForm>): Record<string, string> => ({
    ...(parsed.success ? {} : forIssues(parsed.error.issues)),
    ...(returned && returned < issuedDay ? { returnedAt: t('return.beforeIssue') } : {}),
  });
  const { errors, refuse, clear, formProps } = useFormErrors(() => problems(parseForm()));
  const [unsure, setUnsure] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const parsed = parseForm();
    const found = problems(parsed);
    if (!parsed.success || Object.keys(found).length > 0) {
      refuse(found, event.currentTarget);
      return;
    }
    clear();
    setSaving(true);
    try {
      await api.returnAssignment(assignmentId, parsed.data);
      toast(tc('toast.saved'));
      onDone();
    } catch (error) {
      if (noAnswer(error)) setUnsure(true);
      setFailure(forError(error));
      setSaving(false);
    }
  }

  return (
    <Modal title={t('return.title', { count: qty, qty: formatInt(qty, locale) })} onClose={unsure ? onDone : onClose} onSubmit={(e) => void submit(e)} confirm={t('return.confirm')} saving={saving} failure={failure} check={formProps}>
      <SelectField id="return-condition" label={t('return.condition')} className="min-h-11" value={condition} onChange={(e) => setCondition(e.target.value as AssetConditionValue)}>
        {Object.values(AssetCondition).map((c) => <option key={c} value={c}>{t(`conditions.${c}`)}</option>)}
      </SelectField>
      <Field id="return-date" label={t('return.returnedAt')} required error={errors.returnedAt}>
        <Input name="returnedAt" ltr type="date" className="min-h-11" value={returned} min={issuedDay} max={today} onChange={(e) => setReturned(e.target.value)} />
      </Field>
      <Field id="return-notes" label={t('return.notes')} error={errors.notes}>
        <Input name="notes" className="min-h-11" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </Modal>
  );
}

const TEXTAREA = `min-h-12 w-full ${CONTROL}`;

/**
 * Creates an asset, or edits one when `asset` is given (D-028). The shared schemas decide what is valid;
 * a total below what is assigned is the server's refusal, shown translated. The figures shown afterwards
 * are re-read from the server by the caller.
 */
export function AssetFormDialog({ asset, details, onClose, onDone }: {
  asset?: Asset;
  details?: { notes: string | null; serialNumbers: string[] };
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation('assets');
  const api = useApi();
  const toast = useToast();
  const { t: tc } = useTranslation('common');
  const { forError, forIssues } = useErrorText();
  const [name, setName] = useState(asset?.name ?? '');
  const [category, setCategory] = useState(asset?.category ?? '');
  const [unitPrice, setUnitPrice] = useState(asset?.unitPrice ?? '');
  const [totalQty, setTotalQty] = useState(asset ? String(asset.totalQty) : '');
  const [notes, setNotes] = useState(details?.notes ?? '');
  const [serials, setSerials] = useState((details?.serialNumbers ?? []).join('\n'));
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // D-246: what was typed is not lost to an Escape, a phone's Back or a slip on Cancel.
  const typed = [name, category, unitPrice, totalQty, notes, serials].join('\0');
  const [opened] = useState(typed);
  const dirty = typed !== opened;
  const { guard } = useUnsavedChanges(dirty);
  const [asking, setAsking] = useState(false);
  // A new asset keeps one id while its form is open: saved again after a lost answer, it is not made twice (D-246).
  const [commandId] = useState(newId);
  /** What the form held when an answer was lost; '' once it held more than one thing then. Null: nothing was lost. */
  const [lost, setLost] = useState<string | null>(null);
  // It may have been saved all the same, so what is behind the form is read again.
  const leave = lost === null ? onClose : onDone;

  const parseForm = () => {
    const qtyText = westernDigits(totalQty).trim();
    const body = {
      name: name.trim(),
      // On edit an emptied optional field is sent empty, which clears it; on create it is left out.
      ...(category.trim() || asset ? { category: category.trim() } : {}),
      unitPrice: westernDigits(unitPrice).trim(),
      totalQty: /^\d+$/.test(qtyText) ? Number(qtyText) : Number.NaN,
      ...(notes.trim() || asset ? { notes: notes.trim() } : {}),
      serialNumbers: serials.split('\n').map((x) => x.trim()).filter(Boolean),
    };
    const parsed = (asset ? updateAssetSchema : createAssetSchema).safeParse(body);
    const found: Record<string, string> = parsed.success ? {} : forIssues(parsed.error.issues);
    // Over the cap: the maximum with its thousands separators.
    if (parsed.error?.issues.some((i) => i.path[0] === 'totalQty' && i.code === 'too_big')) {
      found.totalQty = t('form.totalQtyMax', { max: formatInt(ASSET_TOTAL_QTY_MAX, i18n.language as LocaleValue) });
    }
    if (body.serialNumbers.length > body.totalQty) {
      found.serialNumbers ??= t('form.serialsTooMany', { count: body.totalQty, serials: formatInt(body.serialNumbers.length, i18n.language as LocaleValue), n: formatInt(body.totalQty, i18n.language as LocaleValue) });
    }
    return { body, parsed, found };
  };
  const { errors, refuse, clear, formProps } = useFormErrors(() => parseForm().found);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const { body, parsed, found } = parseForm();
    if (!parsed.success || Object.keys(found).length > 0) {
      refuse(found, event.currentTarget);
      return;
    }
    clear();
    setSaving(true);
    try {
      if (asset) await api.updateAsset(asset.id, parsed.data);
      else {
        const made = await api.createAsset({ ...createAssetSchema.parse(body), clientCommandId: commandId });
        // The one made before the answer was lost is as the form was then. Every field is sent: one emptied since is cleared.
        if (lost !== null && lost !== typed) await api.updateAsset(made.id, updateAssetSchema.parse({ ...body, category: category.trim(), notes: notes.trim() }));
      }
      toast(tc('toast.saved'));
      onDone();
    } catch (error) {
      if (noAnswer(error)) setLost((before) => (before === null || before === typed ? typed : ''));
      setFailure(forError(error));
      setSaving(false);
    }
  }

  return (
    <>
    <Modal open={!asking} title={asset ? t('form.editTitle') : t('form.newTitle')} onClose={() => (dirty ? setAsking(true) : leave())} onSubmit={(e) => void submit(e)} confirm={t('form.save')} saving={saving} failure={failure} check={formProps}>
      <Field id="asset-name" label={t('form.name')} required error={errors.name}>
        <Input name="name" className="min-h-11" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field id="asset-category" label={t('form.category')} error={errors.category}>
        <Input name="category" className="min-h-11" value={category} onChange={(e) => setCategory(e.target.value)} />
      </Field>
      <Field id="asset-price" label={t('form.unitPrice')} required error={errors.unitPrice}>
        <Input name="unitPrice" ltr className="min-h-11" inputMode="decimal" value={unitPrice} onChange={(e) => setUnitPrice(westernDigits(e.target.value))} />
      </Field>
      <Field id="asset-total" label={t('form.totalQty')} required error={errors.totalQty}>
        <Input name="totalQty" ltr className="min-h-11" inputMode="numeric" value={totalQty} onChange={(e) => setTotalQty(westernDigits(e.target.value))} />
      </Field>
      <Field id="asset-notes" label={t('form.notes')} error={errors.notes}>
        <Input name="notes" className="min-h-11" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <div className="space-y-1.5">
        <label htmlFor="asset-serials" className="block text-sm font-semibold text-ink">{t('form.serials')}</label>
        <textarea id="asset-serials" name="serialNumbers" dir="ltr" /* logical-css-ignore: serial numbers are direction-fixed content */ rows={4} className={TEXTAREA} value={serials} onChange={(e) => setSerials(e.target.value)} aria-invalid={errors.serialNumbers ? true : undefined} aria-describedby={errors.serialNumbers ? 'asset-serials-hint asset-serials-error' : 'asset-serials-hint'} />
        <p id="asset-serials-hint" className="text-sm text-ink-subtle">{t('form.serialsHint')}</p>
        {errors.serialNumbers && <FieldError id="asset-serials-error">{errors.serialNumbers}</FieldError>}
      </div>
    </Modal>
    {asking && (
      <ConfirmDialog title={t('form.leave')} body={tc('unsaved.body')} confirm={t('form.leaveConfirm')} confirmVariant="danger" onCancel={() => setAsking(false)} onConfirm={leave} />
    )}
    {guard}
    </>
  );
}
