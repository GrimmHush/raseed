import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { createItemSchema, CustomFieldEntity, ERROR_CODES, Role, updateItemSchema, type LocaleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Category, type Item, type ItemDetail } from '../api/queries';
import { customFieldIssues, itemFieldErrors, serverFields, useErrorText, type FieldErrors } from '../auth/formErrors';
import { useAuth } from '../auth/AuthProvider';
import { AppShell } from '../components/shell/AppShell';
import { CustomFieldInputs, customFieldsBody, customFieldValues, useCustomFieldDefinitions, type CustomFieldIssue } from '../components/CustomFieldInputs';
import { displayName } from '../components/itemName';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { isStaleWrite, StaleWriteAlert } from '../components/StaleWriteAlert';
import { ProjectMinTable } from '../components/ProjectMinTable';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { SelectField } from '../components/ui/SelectField';

interface Values {
  code: string;
  nameEn: string;
  nameAr: string;
  categoryId: string;
  unit: string;
  minQty: string;
  tracksExpiry: boolean;
  active: boolean;
}

const BLANK: Values = { code: '', nameEn: '', nameAr: '', categoryId: '', unit: '', minQty: '', tracksExpiry: false, active: true };

const fromItem = (item: Item): Values => ({
  code: item.code,
  nameEn: item.nameEn ?? '',
  nameAr: item.nameAr ?? '',
  categoryId: item.categoryId,
  unit: item.unit,
  minQty: item.minQty ?? '',
  tracksExpiry: item.tracksExpiry,
  active: item.active,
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [cats, found] = await Promise.all([api.listCategories(), id ? api.getItem(id) : null]);
        if (!live) return;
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
      <main id="main" className="mx-auto w-full max-w-2xl space-y-6 p-4 sm:p-6">
        <PageHeader title={t(id ? 'catalog:form.editTitle' : 'catalog:form.addTitle')} />
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" onClick={() => setAttempt((n) => n + 1)}>{t('common:actions.retry')}</Button>
          </div>
        )}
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
          />
        )}
        {/* Outside the keyed editor (and outside its form: each row saves itself, and Enter in a row must not submit
            the item). Keyed by the item only, so a Reload of the item after STALE_WRITE keeps minimums typed here. */}
        {ready && id && session?.user.role === Role.STORES_MANAGER && <ProjectMinTable key={id} itemId={id} />}
      </main>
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
}

function ItemEditor({ itemId, version, onReload, categories, initial, initialCustom, codeLockedAtStart }: ItemEditorProps) {
  const { t, i18n } = useTranslation(['catalog', 'common']);
  const api = useApi();
  const navigate = useNavigate();
  const { forCode, forError } = useErrorText();
  const locale = i18n.language as LocaleValue;

  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [codeLocked, setCodeLocked] = useState(codeLockedAtStart);
  const [saving, setSaving] = useState(false);
  // The company's custom item fields (D-035): active definitions only, so a stored value of a deactivated field is left alone.
  const [defsRead, setDefsRead] = useState(0);
  const customDefs = useCustomFieldDefinitions(CustomFieldEntity.ITEM, defsRead);
  const [customValues, setCustomValues] = useState(initialCustom);
  const [customErrors, setCustomErrors] = useState<CustomFieldIssue[]>([]);

  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((v) => ({ ...v, [key]: value }));
  const errorText = { names: t('catalog:form.namesRequired'), generic: forCode(ERROR_CODES.VALIDATION_FAILED) };

  /** Field errors if the failure names a field the form shows, else a form-level message: never nothing. */
  function showFailure(fields: { path: string; code: string }[], fallback: string) {
    const mapped = itemFieldErrors(fields, errorText);
    if (Object.keys(mapped).length > 0) setErrors(mapped);
    else setFormError(fallback);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    setStale(false);
    setCustomErrors([]);
    // Names go as typed. On create the schema reads blank as "not provided"; on update it reads blank as
    // "clear", which is how a wrong name is removed. Whether a name is the LAST one is the database's call.
    const customFields = customFieldsBody(customDefs ?? [], customValues, itemId ? 'update' : 'create', initialCustom);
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
    };
    const parsed = itemId
      ? updateItemSchema.safeParse({ ...body, active: values.active, ...(codeLocked ? {} : { code: values.code }), version })
      : createItemSchema.safeParse({ ...body, code: values.code });
    if (!parsed.success) {
      showFailure(
        parsed.error.issues.map((i) => ({ path: String(i.path[0] ?? ''), code: i.code })),
        forCode(ERROR_CODES.VALIDATION_FAILED),
      );
      return;
    }
    setSaving(true);
    try {
      if (itemId) await api.updateItem(itemId, parsed.data as Parameters<typeof api.updateItem>[1]);
      else await api.createItem(parsed.data as Parameters<typeof api.createItem>[0]);
      void navigate('/items');
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      if (isStaleWrite(error)) setStale(true);
      else if (code === ERROR_CODES.ITEM_CODE_TAKEN || code === ERROR_CODES.ITEM_CODE_IMMUTABLE) {
        // The server knows better than the movement check that enabled this field.
        if (code === ERROR_CODES.ITEM_CODE_IMMUTABLE) {
          setCodeLocked(true);
          // Show the code the item really has, not the one it was just refused for.
          set('code', initial.code);
        }
        setErrors({ code: forError(error) });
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
  const categoryHint = errors.categoryId ?? (categories.length === 0 ? t('catalog:form.noCategories') : undefined);

  return (
    <Card>
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
      {formError && <Alert>{formError}</Alert>}
      {stale && <StaleWriteAlert onReload={onReload} />}
      <Field
        id="item-code"
        label={t('catalog:form.code')}
        hint={codeLocked ? t('catalog:form.codeLocked') : t('catalog:form.codeHint')}
        error={errors.code}
      >
        {/* Typed as the user wishes: the shared schema trims and uppercases, so the API sees one canonical code. */}
        <Input ltr value={values.code} disabled={codeLocked} onChange={(event) => set('code', event.target.value)} />
      </Field>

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
        {errors.names && <p id="item-names-error" role="alert" className="text-sm font-medium text-danger-700">{errors.names}</p>}
      </div>

      <SelectField
        id="item-category"
        label={t('catalog:form.category')}
        hint={categoryHint}
        value={values.categoryId}
        onChange={(event) => set('categoryId', event.target.value)}
      >
        <option value="">{t('catalog:form.categoryPlaceholder')}</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>{displayName(category, locale)}</option>
        ))}
      </SelectField>

      <Field id="item-unit" label={t('catalog:form.unit')} error={errors.unit}>
        <Input value={values.unit} onChange={(event) => set('unit', event.target.value)} />
      </Field>
      <Field id="item-min-qty" label={t('catalog:form.minQty')} error={errors.minQty}>
        <Input ltr inputMode="decimal" value={values.minQty} onChange={(event) => set('minQty', westernDigits(event.target.value))} />
      </Field>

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

      <ReadOnlyReason />
      <div className="flex items-center gap-3">
        <Button type="submit" writes loading={saving}>{t('common:actions.save')}</Button>
        <Link to="/items" className="flex min-h-11 items-center px-3 text-sm font-semibold text-brand-700 hover:underline">
          {t('common:actions.cancel')}
        </Link>
      </div>
    </form>
    </Card>
  );
}
