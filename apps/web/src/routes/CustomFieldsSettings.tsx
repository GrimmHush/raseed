import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  createFieldDefinitionSchema,
  CustomFieldEntity,
  CustomFieldType,
  ERROR_CODES,
  type CustomFieldEntityValue,
  type CustomFieldTypeValue,
  type FieldDefinitionDto,
  type LocaleValue,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { fieldLabel } from '../components/CustomFieldInputs';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { CONTROL } from '../components/ui/control';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { PageHeader } from '../components/ui/PageHeader';
import { SelectField } from '../components/ui/SelectField';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';
import { FieldError } from '../components/ui/FieldError';
import { useToast } from '../components/ui/LiveAnnouncer';

const ENTITIES = [CustomFieldEntity.ITEM, CustomFieldEntity.MOVEMENT] as const;
const TYPES = [CustomFieldType.TEXT, CustomFieldType.NUMBER, CustomFieldType.DATE, CustomFieldType.SELECT] as const;

type Dialog = { entity: CustomFieldEntityValue; def?: FieldDefinitionDto };

/**
 * Management's custom field definitions (D-035), one list per entity, with a dialog to create or edit one. Inactive
 * definitions are listed (they can be switched back on); the key, type and entity of a definition never change.
 */
export function CustomFieldsSettings() {
  const { t, i18n } = useTranslation(['settings', 'common']);
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { session } = useAuth();
  const { forError } = useErrorText();
  const [lists, setLists] = useState<Record<CustomFieldEntityValue, FieldDefinitionDto[]> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const load = useCallback(async () => {
    try {
      const [item, movement] = await Promise.all(ENTITIES.map((entity) => api.listCustomFields(entity)));
      const byOrder = (list: FieldDefinitionDto[]) => [...list].sort((a, b) => a.sortOrder - b.sortOrder);
      setLists({ [CustomFieldEntity.ITEM]: byOrder(item!), [CustomFieldEntity.MOVEMENT]: byOrder(movement!) });
      setLoadError(null);
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError]);
  const signedIn = session !== null;
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  if (!session) return null;

  return (
    <>
      <AppShell>
      <Page width="reading">
        <PageHeader title={t('settings:customFields.title')} subtitle={t('settings:customFields.intro')} />
        <ReadOnlyReason />
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton onRetry={() => load()} />
          </div>
        )}
        {lists && ENTITIES.map((entity) => {
          const heading = t(`settings:customFields.entities.${entity}`);
          return (
            <Card
              key={entity}
              title={heading}
              actions={
                <Button writes className="min-h-11" aria-label={t('settings:customFields.addTo', { entity: heading })} onClick={() => setDialog({ entity })}>
                  {t('settings:customFields.add')}
                </Button>
              }
            >
              {lists[entity].length === 0 ? (
                <EmptyState title={t('settings:customFields.empty')} />
              ) : (
                <ul aria-label={heading} className="-mx-5 -mb-5 divide-y divide-slate-200 border-t border-slate-200 sm:-mx-7 sm:-mb-7">
                  {lists[entity].map((def) => (
                    <li key={def.id} className="flex min-h-14 items-center justify-between gap-3 px-5 py-4 sm:px-7">
                      <div className="min-w-0">
                        <span className="block truncate font-semibold text-ink"><bdi>{fieldLabel(def, locale)}</bdi></span>
                        <p className="text-sm text-ink-muted">
                          <bdi className="font-mono">{def.key}</bdi> · {t(`settings:customFields.types.${def.type}`)}
                          {def.required && ` · ${t('settings:customFields.required')}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        {!def.active && <Badge tone="neutral">{t('settings:customFields.inactive')}</Badge>}
                        <Button
                          variant="ghost"
                          writes
                          className="min-h-11"
                          aria-label={t('settings:customFields.editLabel', { label: fieldLabel(def, locale), interpolation: { escapeValue: false } })}
                          onClick={() => setDialog({ entity, def })}
                        >
                          {t('settings:customFields.edit')}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          );
        })}
      </Page>
      </AppShell>
      {dialog && (
        <FieldDialog
          // A different definition is a different form.
          key={dialog.def?.id ?? `new-${dialog.entity}`}
          entity={dialog.entity}
          def={dialog.def}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); void load(); }}
        />
      )}
    </>
  );
}

/** The shared schema's ceiling for a sort order, so the field's own error shows rather than the generic one. */
const MAX_SORT_ORDER = 100000;

type Errors = Partial<Record<'key' | 'labels' | 'options' | 'sortOrder', string>>;

function FieldDialog({ entity, def, onClose, onSaved }: {
  entity: CustomFieldEntityValue;
  def: FieldDefinitionDto | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(['settings', 'common']);
  const api = useApi();
  const { forError, forCode } = useErrorText();
  const ref = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState(def?.key ?? '');
  const toast = useToast();
  const { t: tc } = useTranslation('common');
  const [labelEn, setLabelEn] = useState(def?.labelEn ?? '');
  const [labelAr, setLabelAr] = useState(def?.labelAr ?? '');
  const [type, setType] = useState<CustomFieldTypeValue>(def?.type ?? CustomFieldType.TEXT);
  const [required, setRequired] = useState(def?.required ?? false);
  const [options, setOptions] = useState((def?.options ?? []).join('\n'));
  const [sortOrder, setSortOrder] = useState(def ? String(def.sortOrder) : '');
  const [active, setActive] = useState(def?.active ?? true);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const isSelect = type === CustomFieldType.SELECT;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const next: Errors = {};
    const order = westernDigits(sortOrder).trim();
    if (order !== '' && (!/^\d{1,6}$/.test(order) || Number(order) > MAX_SORT_ORDER)) next.sortOrder = t('settings:customFields.errors.generic');
    const optionList = isSelect ? options.split('\n').map((line) => line.trim()).filter(Boolean) : [];
    const sort = order === '' ? {} : { sortOrder: Number(order) };

    if (def) {
      if (isSelect && (optionList.length < 1 || new Set(optionList).size !== optionList.length)) next.options = t('settings:customFields.errors.options');
      if (!labelEn.trim() && !labelAr.trim()) next.labels = t('settings:customFields.errors.labels');
      if (Object.keys(next).length > 0) { setErrors(next); return; }
      await run(() => api.updateCustomField(def.id, {
        labelEn, labelAr, required, active, ...(isSelect ? { options: optionList } : {}), ...sort,
      }));
      return;
    }

    const parsed = createFieldDefinitionSchema.safeParse({
      entity, key: key.trim(), labelEn, labelAr, type, required, ...(isSelect ? { options: optionList } : {}), ...sort,
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const head = String(issue.path[0]);
        if (head === 'key') next.key ??= t('settings:customFields.errors.key');
        else if (head === 'labelEn' || head === 'labelAr') next.labels ??= t('settings:customFields.errors.labels');
        else if (head === 'options') next.options ??= t('settings:customFields.errors.options');
      }
    }
    if (!parsed.success || Object.keys(next).length > 0) {
      setErrors(next);
      if (Object.keys(next).length === 0) setFormError(forCode(ERROR_CODES.VALIDATION_FAILED));
      return;
    }
    await run(() => api.createCustomField(parsed.data));
  }

  async function run(request: () => Promise<unknown>) {
    setSaving(true);
    try {
      await request();
      toast(tc('toast.saved'));
      onSaved();
    } catch (error) {
      if (error instanceof ApiError && error.code === ERROR_CODES.CUSTOM_FIELD_KEY_TAKEN) setErrors({ key: forError(error) });
      else setFormError(forError(error));
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="cf-dialog-title"
      onClose={onClose}
      className="m-auto max-h-[90dvh] w-[min(32rem,calc(100%-2rem))] animate-rise rounded-card p-0 text-start shadow-raised backdrop:bg-slate-900/40"
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-5 p-6 sm:p-7">
        <h2 id="cf-dialog-title" className="text-xl font-semibold tracking-tight rtl:tracking-normal text-ink">
          {t(def ? 'settings:customFields.form.editTitle' : 'settings:customFields.form.createTitle')}
        </h2>
        {formError && <Alert>{formError}</Alert>}
        <Field id="cf-key" label={t('settings:customFields.form.key')} hint={t('settings:customFields.form.keyHint')} error={errors.key} required={!def}>
          <Input ltr className="min-h-11" value={key} disabled={Boolean(def)} autoComplete="off" onChange={(event) => setKey(event.target.value)} />
        </Field>
        <div className="space-y-2">
          <Field id="cf-label-en" label={t('settings:customFields.form.labelEn')} invalid={Boolean(errors.labels)}>
            <Input className="min-h-11" value={labelEn} onChange={(event) => setLabelEn(event.target.value)} />
          </Field>
          <Field id="cf-label-ar" label={t('settings:customFields.form.labelAr')} hint={t('settings:customFields.form.labelsHint')} error={errors.labels}>
            <Input className="min-h-11" value={labelAr} onChange={(event) => setLabelAr(event.target.value)} />
          </Field>
        </div>
        <SelectField
          id="cf-type"
          label={t('settings:customFields.form.type')}
          hint={def ? t('settings:customFields.form.typeLocked') : undefined}
          className="min-h-11"
          value={type}
          disabled={Boolean(def)}
          onChange={(event) => setType(event.target.value as CustomFieldTypeValue)}
        >
          {TYPES.map((option) => <option key={option} value={option}>{t(`settings:customFields.types.${option}`)}</option>)}
        </SelectField>
        {isSelect && (
          <div className="space-y-1.5">
            <div className="flex items-baseline gap-1.5">
              <label htmlFor="cf-options" className="block text-sm font-semibold text-ink">{t('settings:customFields.form.options')}</label>
              <span aria-hidden="true" className="text-sm text-ink-subtle">{t('common:form.required')}</span>
            </div>
            <textarea
              id="cf-options"
              // Options are free text in either script: each reads in its own direction (checklist 06).
              dir="auto"
              rows={4}
              value={options}
              aria-required="true"
              aria-invalid={Boolean(errors.options) || undefined}
              aria-describedby={errors.options ? 'cf-options-hint cf-options-error' : 'cf-options-hint'}
              onChange={(event) => setOptions(event.target.value)}
              className={`min-h-12 w-full ${CONTROL}`}
            />
            <p id="cf-options-hint" className="text-sm text-ink-subtle">{t('settings:customFields.form.optionsHint')}</p>
            {errors.options && <FieldError id="cf-options-error" role="alert">{errors.options}</FieldError>}
          </div>
        )}
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
          <input type="checkbox" checked={required} onChange={(event) => setRequired(event.target.checked)} className="size-5" />
          {t('settings:customFields.form.required')}
        </label>
        <Field id="cf-sort" label={t('settings:customFields.form.sortOrder')} error={errors.sortOrder}>
          <Input ltr inputMode="numeric" className="min-h-11" value={sortOrder} onChange={(event) => setSortOrder(westernDigits(event.target.value))} />
        </Field>
        {def && (
          <div>
            <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
              <input type="checkbox" checked={active} aria-describedby="cf-active-hint" onChange={(event) => setActive(event.target.checked)} className="size-5" />
              {t('settings:customFields.form.active')}
            </label>
            <p id="cf-active-hint" className="text-sm text-ink-subtle">{t('settings:customFields.form.activeHint')}</p>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={() => ref.current?.close()}>{t('common:actions.cancel')}</Button>
          <Button type="submit" writes loading={saving} className="min-h-11">{t('settings:customFields.form.save')}</Button>
        </div>
      </form>
    </dialog>
  );
}
