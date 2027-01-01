import { useEffect, useRef, useState, type FocusEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { createItemSchema, CustomFieldEntity, ERROR_CODES, ownField, Role, updateItemSchema, type ItemSummaryResponse, type LocaleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Category, type Item, type ItemDetail } from '../api/queries';
import { useItemChecks } from '../api/itemChecks';
import { useUnsavedChanges } from '../pwa/unsavedChanges';
import { customFieldIssues, itemFieldErrors, serverFields, useErrorText, type FieldErrors, type ShownField } from '../auth/formErrors';
import { useAuth } from '../auth/AuthProvider';
import { useCanWrite } from '../auth/useSubscription';
import { AppShell } from '../components/shell/AppShell';
import { CustomFieldInputs, customFieldsBody, customFieldValues, useCustomFieldDefinitions, type CustomFieldIssue } from '../components/CustomFieldInputs';
import { displayName } from '../components/itemName';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { isStaleWrite, StaleWriteAlert } from '../components/StaleWriteAlert';
import { SameNameWarning } from '../components/SameNameWarning';
import { ProjectMinTable } from '../components/ProjectMinTable';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { ErrorSummary } from '../components/ui/ErrorSummary';
import { blurIntoSubmit, blurUpdate, useChangedFields, useRecheck } from '../components/ui/formValidation';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { Textarea } from '../components/ui/Textarea';
import { useToast } from '../components/ui/LiveAnnouncer';
import { SelectField } from '../components/ui/SelectField';
import { Page } from '../components/ui/Page';
import { FieldError } from '../components/ui/FieldError';
import { LoadingStatus } from '../components/ui/LoadingStatus';

interface Values {
  code: string;
  nameEn: string;
  nameAr: string;
  categoryId: string;
  unit: string;
  minQty: string;
  tracksExpiry: boolean;
  active: boolean;
  dimensions: string;
  pcsPerBox: string;
  m2PerBox: string;
  imageUrl: string;
  notes: string;
}

/** The optional details (D-237): sent only when written, or changed on an edit, so an old value is never a reason to refuse one. */
const DETAILS = ['dimensions', 'pcsPerBox', 'm2PerBox', 'imageUrl', 'notes'] as const;

const FIELD_OF_ID_BY_KEY: Partial<Record<keyof Values, ShownField>> = {
  code: 'code', nameEn: 'nameEn', nameAr: 'nameAr', categoryId: 'categoryId', unit: 'unit', minQty: 'minQty',
  dimensions: 'dimensions', pcsPerBox: 'pcsPerBox', m2PerBox: 'm2PerBox', imageUrl: 'imageUrl', notes: 'notes',
};

/** Whether two sets of custom values say the same; a key one side lacks reads as blank, as the inputs show it. */
function sameCustomValues(a: Record<string, string>, b: Record<string, string>): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => (ownField(a, key) ?? '') === (ownField(b, key) ?? ''));
}

const BLANK: Values = { code: '', nameEn: '', nameAr: '', categoryId: '', unit: '', minQty: '', tracksExpiry: false, active: true, dimensions: '', pcsPerBox: '', m2PerBox: '', imageUrl: '', notes: '' };

/** The control ids whose blur is checked, and the error each one owns. */
const FIELD_OF_ID: Record<string, ShownField> = {
  'item-code': 'code',
  'item-name-en': 'nameEn',
  'item-name-ar': 'nameAr',
  'item-category': 'categoryId',
  'item-unit': 'unit',
  'item-min-qty': 'minQty',
  'item-dimensions': 'dimensions',
  'item-pcs-per-box': 'pcsPerBox',
  'item-m2-per-box': 'm2PerBox',
  'item-image-url': 'imageUrl',
  'item-notes': 'notes',
};

/** The message for a field and zod issue code (`catalog:form.errors.*`), or undefined for the generic text. */
function specificItemError(t: TFunction, field: ShownField, code: string): string | undefined {
  const tooSmall = code === 'too_small';
  const tooBig = code === 'too_big';
  switch (field) {
    case 'code': return tooSmall ? t('catalog:form.errors.codeRequired') : tooBig ? t('catalog:form.errors.codeTooLong') : undefined;
    case 'nameEn':
    case 'nameAr': return tooBig ? t('catalog:form.errors.nameTooLong') : undefined;
    case 'categoryId': return t('catalog:form.errors.categoryRequired');
    case 'unit': return tooSmall ? t('catalog:form.errors.unitRequired') : tooBig ? t('catalog:form.errors.unitTooLong') : undefined;
    case 'minQty': return t('catalog:form.errors.minQtyInvalid');
    case 'dimensions': return t('catalog:form.errors.dimensionsTooLong');
    case 'pcsPerBox': return t('catalog:form.errors.pcsInvalid');
    case 'm2PerBox': return t('catalog:form.errors.m2Invalid');
    case 'imageUrl': return t('catalog:form.errors.imageUrlInvalid');
    case 'notes': return t('catalog:form.errors.notesTooLong');
    default: return undefined;
  }
}

const fromItem = (item: Item): Values => ({
  code: item.code,
  nameEn: item.nameEn ?? '',
  nameAr: item.nameAr ?? '',
  categoryId: item.categoryId,
  unit: item.unit,
  minQty: item.minQty ?? '',
  tracksExpiry: item.tracksExpiry,
  active: item.active,
  dimensions: item.dimensions ?? '',
  pcsPerBox: item.pcsPerBox === null ? '' : String(item.pcsPerBox),
  m2PerBox: item.m2PerBox ?? '',
  imageUrl: item.imageUrl ?? '',
  notes: item.notes ?? '',
});

/** Create at /items/new, edit at /items/:id/edit. Both routes sit behind the STORES_MANAGER guard. */
export function ItemForm() {
  const { t } = useTranslation(['catalog', 'common']);
  const { id } = useParams();
  const api = useApi();
  const { forError } = useErrorText();
  const { session } = useAuth();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [existing, setExisting] = useState<ItemDetail | null>(null);
  const [autoCodes, setAutoCodes] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [cats, found, auto] = await Promise.all([
          api.listCategories(),
          id ? api.getItem(id) : null,
          // Only a new item is given a code. Without the setting the form still works: the code is typed.
          id ? false : api.getCompany().then((company) => company.autoItemCodes ?? false, () => false),
        ]);
        if (!live) return;
        setAutoCodes(auto);
        setCategories(cats);
        setExisting(found);
        setLoadError(null);
      } catch (error) {
        if (live) setLoadError(forError(error));
      }
    })();
    return () => { live = false; };
  }, [api, forError, id, attempt]);

  // The fetched item counts only while it is the one the route names. `existing` still holds the previous
  // item for a moment after the id changes, and a form built from it would show one item under another's
  // id and save over it.
  const current = id && existing?.id === id ? existing : null;
  const ready = categories !== null && (!id || current !== null);

  return (
    <AppShell>
      <Page width="form">
        <PageHeader title={t(id ? 'catalog:form.editTitle' : 'catalog:form.addTitle')} />
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="secondary" onClick={() => { setLoadError(null); setAttempt((n) => n + 1); }}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {!ready && !loadError && <LoadingStatus shape="form" rows={6} />}
        {ready && (
          <ItemEditor
            // A different item is a different form, not the same one with stale values; so is the same item read again
            // at a newer version (the Reload after STALE_WRITE, D-128).
            key={`${id ?? 'new'}:${current?.version ?? ''}`}
            itemId={id}
            version={current?.version}
            onReload={() => setAttempt((n) => n + 1)}
            categories={categories}
            initial={current ? fromItem(current) : BLANK}
            initialCustom={current ? customFieldValues(current.customFields) : {}}
            codeLockedAtStart={current?.hasMovements ?? false}
            autoCodes={autoCodes}
            onAutoCodes={setAutoCodes}
          />
        )}
        {/* Outside the keyed editor (and outside its form: each row saves itself, and Enter in a row must not submit
            the item). Keyed by the item only, so a Reload of the item after STALE_WRITE keeps minimums typed here. */}
        {ready && id && session?.user.role === Role.STORES_MANAGER && <ProjectMinTable key={id} itemId={id} />}
      </Page>
    </AppShell>
  );
}

interface ItemEditorProps {
  itemId: string | undefined;
  /** O8 (D-128): the version the item was loaded at, sent back with the save. */
  version: number | undefined;
  /** Reads the item again (after STALE_WRITE). */
  onReload: () => void;
  categories: Category[];
  initial: Values;
  initialCustom: Record<string, string>;
  codeLockedAtStart: boolean;
  /** M37 (D-235): the company has its new items' codes made from the category. */
  autoCodes: boolean;
  onAutoCodes: (on: boolean) => void;
}

function ItemEditor({ itemId, version, onReload, categories, initial, initialCustom, codeLockedAtStart, autoCodes, onAutoCodes }: ItemEditorProps) {
  const { t, i18n } = useTranslation(['catalog', 'common']);
  const api = useApi();
  const navigate = useNavigate();
  const toast = useToast();
  const { forCode, forError } = useErrorText();
  const locale = i18n.language as LocaleValue;

  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [codeLocked, setCodeLocked] = useState(codeLockedAtStart);
  const [saving, setSaving] = useState(false);
  const checks = useItemChecks();
  // M37 (D-235): the last code the app filled in. While the field still holds it, a change of category may replace it.
  const [madeCode, setMadeCode] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const canWrite = useCanWrite();
  // The items that share the names now in the form; null until asked, or once a name changes.
  const [sameName, setSameName] = useState<readonly ItemSummaryResponse[] | null>(null);
  // D-236: stock is recorded in the item's unit, so a new unit rewords every quantity and converts none. The first Save
  // with one stops to say so; the second goes on.
  const [unitAsked, setUnitAsked] = useState(false);
  const unitChanged = Boolean(itemId) && codeLocked && values.unit.trim().toLowerCase() !== initial.unit.trim().toLowerCase();
  const latest = useRef(values);
  latest.current = values;
  // The company's custom item fields (D-035): active definitions only, so a stored value of a deactivated field is left alone.
  const [defsRead, setDefsRead] = useState(0);
  const customDefs = useCustomFieldDefinitions(CustomFieldEntity.ITEM, defsRead);
  const [customValues, setCustomValues] = useState(initialCustom);
  const [customErrors, setCustomErrors] = useState<CustomFieldIssue[]>([]);

  // M22 Task 2: a failed submit shows the summary (focused by the counter); blur checks only a field the user changed.
  const [summaryShown, setSummaryShown] = useState(false);
  const [submitCount, setSubmitCount] = useState(0);
  const { markChanged, takeChanged, clear: clearChanged } = useChangedFields<ShownField>();
  // M22 Task 5: leaving with anything changed from what the form opened with asks first.
  const dirty = (Object.keys(initial) as (keyof Values)[]).some((key) => values[key] !== initial[key]) || !sameCustomValues(customValues, initialCustom);
  const { allowLeave, guard } = useUnsavedChanges(dirty);

  // M32 ruling 5: while a field shows an error, each keystroke is checked, so the message goes when the value is right.
  const recheck = useRecheck<ShownField>((field) => {
    if (errors[field] || ((field === 'nameEn' || field === 'nameAr') && errors.names)) judge(field);
  });

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    if (key in FIELD_OF_ID_BY_KEY) {
      markChanged(FIELD_OF_ID_BY_KEY[key]!);
      recheck(FIELD_OF_ID_BY_KEY[key]!);
    }
    if (key === 'nameEn' || key === 'nameAr') setSameName(null);
    if (key === 'unit') setUnitAsked(false);
    setValues((v) => ({ ...v, [key]: value }));
  };

  /** Puts the category's next code in the field, unless the code or the category changed while it was asked for. */
  async function fillCode(categoryId: string, replacing: string) {
    setCodeBusy(true);
    try {
      const { code } = await checks.suggestCode(categoryId);
      if (latest.current.categoryId !== categoryId || latest.current.code !== replacing) return false;
      setMadeCode(code);
      set('code', code);
      return true;
    } catch {
      if (latest.current.categoryId === categoryId) setErrors((shown) => ({ ...shown, code: t('catalog:form.suggestFailed') }));
      return false;
    } finally {
      setCodeBusy(false);
    }
  }

  function onCategory(categoryId: string) {
    set('categoryId', categoryId);
    if (autoCodes && categoryId && (values.code === '' || values.code === madeCode)) void fillCode(categoryId, values.code);
  }

  /** The company's setting, saved at once: it is not part of this item. */
  async function switchAutoCodes(on: boolean) {
    setSwitching(true);
    setSwitchError(null);
    try {
      onAutoCodes((await checks.setAutoCodes(on)).autoItemCodes ?? on);
      const { categoryId, code } = latest.current;
      if (on && categoryId && code === '') void fillCode(categoryId, code);
    } catch (error) {
      setSwitchError(forError(error));
    } finally {
      setSwitching(false);
    }
  }

  function onSuggest() {
    if (values.categoryId) void fillCode(values.categoryId, values.code);
    else setErrors((shown) => ({ ...shown, categoryId: t('catalog:form.errors.categoryRequired') }));
  }

  /** Asks who has the names in the form; an edit asks only about a changed name. A question that fails never blocks a save. */
  async function findSameName(): Promise<readonly ItemSummaryResponse[]> {
    const { nameEn, nameAr } = latest.current;
    const changed = (now: string, before: string) => (now.trim() !== before.trim() ? now.trim() : '');
    const asked = { nameEn: changed(nameEn, initial.nameEn), nameAr: changed(nameAr, initial.nameAr) };
    if (!asked.nameEn && !asked.nameAr) return [];
    const items = await checks.sameName({ ...asked, excludeId: itemId }).then((found) => found.items, () => []);
    if (latest.current.nameEn === nameEn && latest.current.nameAr === nameAr) setSameName(items);
    return items;
  }
  const errorText = {
    names: t('catalog:form.namesRequired'),
    generic: forCode(ERROR_CODES.VALIDATION_FAILED),
    forIssue: (field: ShownField, code: string) => specificItemError(t, field, code),
  };

  /** Field errors if the failure names a field the form shows, else a form-level message: never nothing. */
  function showFailure(fields: { path: string; code: string }[], fallback: string) {
    const mapped = itemFieldErrors(fields, errorText);
    if (Object.keys(mapped).length > 0) failWith(mapped);
    else setFormError(fallback);
  }

  /** Shows field errors from a submit and hands focus to the summary. */
  function failWith(mapped: FieldErrors) {
    setErrors(mapped);
    setSummaryShown(true);
    setSubmitCount((n) => n + 1);
  }

  /** The one parse both submit and blur run, so a blur says what submit would. */
  function parseForm() {
    // Names go as typed. On create the schema reads blank as "not provided"; on update it reads blank as
    // "clear", which is how a wrong name is removed. Whether a name is the LAST one is the database's call.
    const customFields = customFieldsBody(customDefs ?? [], customValues, itemId ? 'update' : 'create', initialCustom);
    const details = Object.fromEntries(
      DETAILS.filter((key) => (itemId ? values[key] !== initial[key] : values[key].trim() !== '')).map((key) => {
        const written = values[key].trim();
        if (written === '') return [key, null];
        // A count of pieces, not a quantity: text that is no whole number stays text, which the schema refuses.
        return [key, key === 'pcsPerBox' && /^\d{1,9}$/.test(written) ? parseInt(written, 10) : written];
      }),
    );
    const body = {
      nameEn: values.nameEn,
      nameAr: values.nameAr,
      categoryId: values.categoryId,
      unit: values.unit,
      // Blank clears the minimum on an edit (null), where an omitted field would leave the old one in place.
      // A create has nothing to clear, so it simply leaves the field out.
      ...(values.minQty.trim() ? { minQty: values.minQty.trim() } : itemId ? { minQty: null } : {}),
      // An edit always says it, so the box can be unticked; a create leaves the default (off) unsent.
      ...(itemId || values.tracksExpiry ? { tracksExpiry: values.tracksExpiry } : {}),
      // An edit sends nothing while no value changed, else every active field's value (blank as null); a create leaves blanks out.
      ...(customFields ? { customFields } : {}),
      ...details,
    };
    return itemId
      ? updateItemSchema.safeParse({ ...body, active: values.active, ...(codeLocked ? {} : { code: values.code }), version })
      : createItemSchema.safeParse({ ...body, code: values.code });
  }

  function issueFields(parsed: ReturnType<typeof parseForm>) {
    if (parsed.success) return [];
    const issues = parsed.error.issues.map((i) => ({ path: String(i.path[0] ?? ''), code: String(i.code) }));
    // The schema looks at the two names together only once every other field is right; the form says it the first time.
    return !values.nameEn.trim() && !values.nameAr.trim() ? [...issues, { path: 'nameEn', code: 'custom' }] : issues;
  }

  /** What a fresh check says about one field, put in the errors shown. */
  function judge(field: ShownField) {
    const fresh = itemFieldErrors(issueFields(parseForm()), errorText);
    setErrors((current) => {
      const next = blurUpdate(current, field, fresh);
      // The pair message is raised only on submit; an edit may only take it down, once this name is filled.
      if ((field === 'nameEn' || field === 'nameAr') && values[field].trim() !== '') delete next.names;
      return next;
    });
  }

  function onBlur(event: FocusEvent<HTMLFormElement>) {
    if (blurIntoSubmit(event)) return;
    const field = FIELD_OF_ID[(event.target as HTMLElement).id];
    // Only a field edited since its last check: tabbing past an untouched one says nothing, and a server error
    // (ITEM_CODE_TAKEN) stays until the user changes that field.
    if (!field || !takeChanged(field)) return;
    judge(field);
    if (field === 'nameEn' || field === 'nameAr') void findSameName();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    setStale(false);
    setCustomErrors([]);
    clearChanged();
    setSummaryShown(false);
    const parsed = parseForm();
    if (!parsed.success) {
      showFailure(issueFields(parsed), forCode(ERROR_CODES.VALIDATION_FAILED));
      return;
    }
    setSaving(true);
    try {
      // The first Save with a name already in use stops to show it; with the warning on screen, Save goes on.
      const named = sameName === null && (await findSameName()).length > 0;
      if (unitChanged && !unitAsked) setUnitAsked(true);
      if (named || (unitChanged && !unitAsked)) return;
      if (itemId) await api.updateItem(itemId, parsed.data as Parameters<typeof api.updateItem>[1]);
      else await api.createItem(parsed.data as Parameters<typeof api.createItem>[0]);
      allowLeave();
      toast(t('common:toast.itemSaved'));
      void navigate('/items');
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      if (isStaleWrite(error)) setStale(true);
      else if (code === ERROR_CODES.ITEM_CODE_TAKEN || code === ERROR_CODES.ITEM_CODE_IMMUTABLE) {
        // The server knows better than the movement check that enabled this field.
        if (code === ERROR_CODES.ITEM_CODE_IMMUTABLE) {
          setCodeLocked(true);
          // Show the code the item really has, not the one it was just refused for.
          setValues((v) => ({ ...v, code: initial.code }));
        }
        // Someone else took the code the app made: put the next one in, and say so.
        const replaced = code === ERROR_CODES.ITEM_CODE_TAKEN && madeCode !== '' && values.code === madeCode && (await fillCode(values.categoryId, values.code));
        failWith({ code: replaced ? t('catalog:form.codeReplaced') : forError(error) });
      } else if (customFieldIssues(error).length > 0) {
        const issues = customFieldIssues(error);
        setCustomErrors(issues);
        // A refused key the form does not show (a field made, re-activated or required since the definitions were read):
        // say so at form level, and read the definitions again so the next try shows it.
        if (issues.some((i) => !(customDefs ?? []).some((d) => d.key === i.key))) {
          setFormError(forCode(ERROR_CODES.CUSTOM_FIELD_INVALID));
          setDefsRead((n) => n + 1);
        }
      } else {
        showFailure(serverFields(error), forError(error));
      }
    } finally {
      setSaving(false);
    }
  }

  // One message for the pair, so both inputs point at it rather than only sitting above it.
  const namesInvalid = Boolean(errors.names);
  const namesDescribedBy = errors.names ? 'item-names-error' : undefined;
  const categoryHint = categories.length === 0 ? t('catalog:form.noCategories') : undefined;
  // In form order, one entry per shown error; the names pair links to its first input.
  const summary = summaryShown
    ? ([
        ['item-code', errors.code],
        // The pair's one message stands in for a name error on the same input (one link per input).
        ['item-name-en', errors.names ?? errors.nameEn],
        ['item-name-ar', errors.nameAr],
        ['item-category', errors.categoryId],
        ['item-unit', errors.unit],
        ['item-min-qty', errors.minQty],
        ['item-dimensions', errors.dimensions],
        ['item-pcs-per-box', errors.pcsPerBox],
        ['item-m2-per-box', errors.m2PerBox],
        ['item-image-url', errors.imageUrl],
        ['item-notes', errors.notes],
      ] as const).flatMap(([fieldId, message]) => (message ? [{ fieldId, message }] : []))
    : [];

  return (
    <Card>
    <form onSubmit={(event) => void onSubmit(event)} onBlur={onBlur} noValidate className="space-y-4">
      <ErrorSummary id="item-form-errors" errors={summary} focusKey={submitCount} />
      {stale && <StaleWriteAlert onReload={onReload} />}
      <Field
        id="item-code"
        label={t('catalog:form.code')}
        required
        hint={t(codeLocked ? 'catalog:form.codeLocked' : autoCodes ? 'catalog:form.codeAuto' : 'catalog:form.codeHint')}
        error={errors.code}
      >
        {/* Typed as the user wishes: the shared schema trims and uppercases, so the API sees one canonical code. */}
        <Input ltr value={values.code} disabled={codeLocked} onChange={(event) => set('code', event.target.value)} />
      </Field>
      {!itemId && !autoCodes && (
        <Button type="button" variant="secondary" size="sm" loading={codeBusy} onClick={onSuggest}>{t('catalog:form.suggestCode')}</Button>
      )}
      {!itemId && (
        <div>
          <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
            <input
              type="checkbox"
              checked={autoCodes}
              disabled={switching || !canWrite}
              aria-describedby="item-auto-codes-hint"
              onChange={(event) => void switchAutoCodes(event.target.checked)}
              className="size-5"
            />
            {t('catalog:form.autoCodes')}
          </label>
          <p id="item-auto-codes-hint" className="text-xs text-ink-subtle">{t('catalog:form.autoCodesHint')}</p>
          {switchError && <Alert>{switchError}</Alert>}
        </div>
      )}

      <div className="space-y-2">
        <Field id="item-name-en" label={t('catalog:form.nameEn')} error={errors.nameEn} invalid={namesInvalid} describedBy={namesDescribedBy}>
          <Input value={values.nameEn} onChange={(event) => set('nameEn', event.target.value)} />
        </Field>
        <Field
          id="item-name-ar"
          label={t('catalog:form.nameAr')}
          hint={t('catalog:form.namesHint')}
          error={errors.nameAr}
          invalid={namesInvalid}
          describedBy={namesDescribedBy}
        >
          <Input value={values.nameAr} onChange={(event) => set('nameAr', event.target.value)} />
        </Field>
        {errors.names && <FieldError id="item-names-error" role="alert">{errors.names}</FieldError>}
        {sameName !== null && sameName.length > 0 && <SameNameWarning items={sameName} />}
      </div>

      <SelectField
        id="item-category"
        label={t('catalog:form.category')}
        hint={categoryHint}
        error={errors.categoryId}
        required
        value={values.categoryId}
        onChange={(event) => onCategory(event.target.value)}
      >
        <option value="">{t('catalog:form.categoryPlaceholder')}</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>{displayName(category, locale)}</option>
        ))}
      </SelectField>

      <Field id="item-unit" label={t('catalog:form.unit')} required error={errors.unit}>
        <Input value={values.unit} onChange={(event) => set('unit', event.target.value)} />
      </Field>
      {unitAsked && unitChanged && (
        <Alert tone="warning">{t('catalog:form.unitChange', { from: initial.unit, to: values.unit.trim() })}</Alert>
      )}
      <Field id="item-min-qty" label={t('catalog:form.minQty')} error={errors.minQty}>
        <Input ltr inputMode="decimal" value={values.minQty} onChange={(event) => set('minQty', westernDigits(event.target.value))} />
      </Field>

      <fieldset className="space-y-4">
        <legend className="text-sm font-semibold text-ink-muted">{t('catalog:form.details')}</legend>
        <Field id="item-dimensions" label={t('catalog:details.dimensions')} error={errors.dimensions}>
          <Input value={values.dimensions} onChange={(event) => set('dimensions', event.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="item-pcs-per-box" label={t('catalog:details.pcsPerBox')} error={errors.pcsPerBox}>
            <Input ltr inputMode="numeric" value={values.pcsPerBox} onChange={(event) => set('pcsPerBox', westernDigits(event.target.value))} />
          </Field>
          <Field id="item-m2-per-box" label={t('catalog:details.m2PerBox')} error={errors.m2PerBox}>
            <Input ltr inputMode="decimal" value={values.m2PerBox} onChange={(event) => set('m2PerBox', westernDigits(event.target.value))} />
          </Field>
        </div>
        <Field id="item-image-url" label={t('catalog:form.imageUrl')} hint={t('catalog:form.imageUrlHint')} error={errors.imageUrl}>
          <Input ltr inputMode="url" value={values.imageUrl} onChange={(event) => set('imageUrl', event.target.value)} />
        </Field>
        <Field id="item-notes" label={t('catalog:details.notes')} error={errors.notes}>
          <Textarea value={values.notes} onChange={(event) => set('notes', event.target.value)} />
        </Field>
      </fieldset>

      <CustomFieldInputs
        entity={CustomFieldEntity.ITEM}
        definitions={customDefs}
        values={customValues}
        onChange={(next) => { setCustomValues(next); setCustomErrors([]); }}
        errors={customErrors}
      />

      <div>
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
          <input
            type="checkbox"
            checked={values.tracksExpiry}
            aria-describedby="item-expiry-hint"
            onChange={(event) => set('tracksExpiry', event.target.checked)}
            className="size-5"
          />
          {t('catalog:form.tracksExpiry')}
        </label>
        <p id="item-expiry-hint" className="text-xs text-ink-subtle">{t('catalog:form.tracksExpiryHint')}</p>
      </div>

      {itemId && (
        <div>
          <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
            <input
              type="checkbox"
              checked={values.active}
              aria-describedby="item-active-hint"
              onChange={(event) => set('active', event.target.checked)}
              className="size-5"
            />
            {t('catalog:form.active')}
          </label>
          <p id="item-active-hint" className="text-xs text-ink-subtle">{t('catalog:form.activeHint')}</p>
        </div>
      )}

      {formError && <Alert>{formError}</Alert>}
      <ReadOnlyReason />
      <div className="flex items-center gap-3">
        <Button type="submit" writes loading={saving}>{t(sameName?.length || (unitAsked && unitChanged) ? 'catalog:form.sameName.save' : 'common:actions.save')}</Button>
        <Link to="/items" className="flex min-h-11 items-center px-3 text-sm font-semibold text-brand-700 hover:underline">
          {t('common:actions.cancel')}
        </Link>
      </div>
    </form>
    {guard}
    </Card>
  );
}
