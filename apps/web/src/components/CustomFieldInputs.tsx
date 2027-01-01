import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { i18n as I18n } from 'i18next';
import {
  CustomFieldType,
  ownField,
  type CustomFieldEntityValue,
  type FieldDefinitionDto,
  type LocaleValue,
} from '@raseed/shared';
import { useApi } from '../api/queries';
import { definitionsFromCache, useCacheRead } from '../offline/cache';
import { Field } from './ui/Field';
import { Input } from './ui/Input';
import { SelectField } from './ui/SelectField';
import { westernDigits } from './westernDigits';

/** One refused value of a 422 CUSTOM_FIELD_INVALID: which key, and why. */
export interface CustomFieldIssue { key: string; reason: string }

/** The label in the reader's language, falling back to the other one (a definition needs at least one). */
export function fieldLabel(def: FieldDefinitionDto, locale: LocaleValue): string {
  const [first, second] = locale === 'ar' ? [def.labelAr, def.labelEn] : [def.labelEn, def.labelAr];
  return first || second || def.key;
}

/** Why a custom value was refused, in the reader's language; a reason this build has no text for reads as a type error. */
export function customFieldReasonText(i18n: I18n, reason: string): string {
  return i18n.t(i18n.exists(`common:customFields.reason.${reason}`) ? `common:customFields.reason.${reason}` : 'common:customFields.reason.TYPE');
}

/**
 * The active definitions of one entity in sortOrder, or null while they load. A failed read yields none: a form must
 * stay usable without its custom fields, and the server's CUSTOM_FIELD_INVALID still guards what is sent. Offline, or
 * when the read fails with NETWORK, they come from the reference cache (D-046).
 */
export function useCustomFieldDefinitions(entity: CustomFieldEntityValue | null, refresh = 0): FieldDefinitionDto[] | null {
  const api = useApi();
  const { read } = useCacheRead();
  const [defs, setDefs] = useState<FieldDefinitionDto[] | null>(null);
  useEffect(() => {
    if (entity === null) return;
    let live = true;
    read(() => api.listCustomFields(entity), (reference) => definitionsFromCache(reference, entity)).then(
      (list) => { if (live) setDefs(list.filter((d) => d.active).sort((a, b) => a.sortOrder - b.sortOrder)); },
      () => { if (live) setDefs([]); },
    );
    return () => { live = false; };
  }, [api, entity, refresh, read]);
  return defs;
}

/** Stored values as the inputs hold them: text, never null. */
export function customFieldValues(stored: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(stored ?? {})) if (value !== null && value !== undefined) out[key] = String(value);
  return out;
}

/** A typed number as the API takes it: Western digits, a point for the decimal, no thousands separators (٬ , or spaces). */
export function normaliseNumber(text: string): string {
  return westernDigits(text).replace(/[٬,\s]/g, '');
}

/**
 * The `customFields` of a write body, for the active `definitions` only (a stored value of a deactivated field is left
 * alone). A blank value is left out on create. On update nothing is sent while no value differs from `initial` (so a
 * newly required field cannot block an edit that leaves the fields alone); once one differs, EVERY active definition's
 * current value is sent (a blank one as null), because the server reads `customFields` as the complete set of active
 * values and drops any active key it is not sent. Undefined when there is nothing to send.
 */
export function customFieldsBody(
  definitions: readonly FieldDefinitionDto[],
  values: Record<string, string>,
  mode: 'create' | 'update',
  initial: Record<string, string> = {},
): Record<string, string | null> | undefined {
  const out: Record<string, string | null> = {};
  let changed = false;
  for (const def of definitions) {
    const raw = ownField(values, def.key) ?? '';
    const text = (def.type === CustomFieldType.NUMBER ? normaliseNumber(raw) : raw).trim();
    if (mode === 'update') {
      if (text !== (ownField(initial, def.key) ?? '').trim()) changed = true;
      out[def.key] = text || null;
    } else if (text) out[def.key] = text;
  }
  if (mode === 'update') return changed ? out : undefined;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The required fields a new entry leaves blank, as the server would name them: for an entry it will judge only later. */
export function missingCustomFields(definitions: readonly FieldDefinitionDto[], values: Record<string, string>): CustomFieldIssue[] {
  return definitions
    .filter((def) => def.required && !customFieldsBody([def], values, 'create'))
    .map((def) => ({ key: def.key, reason: 'REQUIRED' }));
}

interface CustomFieldInputsProps {
  entity: CustomFieldEntityValue;
  values: Record<string, string>;
  onChange: (values: Record<string, string>) => void;
  /** The `fields` of the server's 422 CUSTOM_FIELD_INVALID. */
  errors?: readonly CustomFieldIssue[];
  /** The caller's own read of the definitions (it needs them to build the body); absent, this component reads them. */
  definitions?: readonly FieldDefinitionDto[] | null;
}

/** The company's active custom fields for `entity`, as inputs, in sortOrder. Renders nothing while there are none. */
export function CustomFieldInputs({ entity, values, onChange, errors = [], definitions }: CustomFieldInputsProps) {
  const own = useCustomFieldDefinitions(definitions === undefined ? entity : null);
  const defs = definitions === undefined ? own : definitions;
  const { t, i18n } = useTranslation('common');
  const locale = i18n.language as LocaleValue;

  if (!defs || defs.length === 0) return null;
  const set = (key: string, value: string) => onChange({ ...values, [key]: value });

  return (
    <>
      {defs.map((def) => {
        const id = `custom-${def.key}`;
        const label = fieldLabel(def, locale);
        const issue = errors.find((e) => e.key === def.key);
        const error = issue ? customFieldReasonText(i18n, issue.reason) : undefined;
        const value = ownField(values, def.key) ?? '';
        if (def.type === CustomFieldType.SELECT) {
          return (
            <SelectField key={def.id} id={id} label={label} className="min-h-11" value={value} error={error} required={def.required} onChange={(event) => set(def.key, event.target.value)}>
              {/* Required too: a blank is the server's REQUIRED to answer, not a first option chosen for the user. */}
              <option value="">{t(def.required ? 'customFields.choose' : 'customFields.none')}</option>
              {/* An option taken off the list since is shown as it stands: what the list shows is what is sent. */}
              {value !== '' && !def.options.includes(value) && <option value={value}>{value}</option>}
              {def.options.map((option) => <option key={option} value={option}>{option}</option>)}
            </SelectField>
          );
        }
        if (def.type === CustomFieldType.DATE) {
          return (
            <Field key={def.id} id={id} label={label} error={error} required={def.required}>
              <Input ltr type="date" className="min-h-11" value={value} onChange={(event) => set(def.key, event.target.value)} />
            </Field>
          );
        }
        if (def.type === CustomFieldType.NUMBER) {
          return (
            <Field key={def.id} id={id} label={label} error={error} required={def.required}>
              <Input ltr inputMode="decimal" className="min-h-11" value={value} onChange={(event) => set(def.key, normaliseNumber(event.target.value))} />
            </Field>
          );
        }
        return (
          <Field key={def.id} id={id} label={label} error={error} required={def.required}>
            <Input className="min-h-11" value={value} onChange={(event) => set(def.key, event.target.value)} />
          </Field>
        );
      })}
    </>
  );
}

/** The non-empty custom values of one record, labelled, in the definitions' order. */
export function customFieldPairs(
  definitions: readonly FieldDefinitionDto[],
  values: Record<string, unknown> | null | undefined,
  locale: LocaleValue,
): { key: string; label: string; value: string }[] {
  return definitions.flatMap((def) => {
    const value = ownField(values, def.key);
    return value === null || value === undefined || String(value) === '' ? [] : [{ key: def.key, label: fieldLabel(def, locale), value: String(value) }];
  });
}

/** Label: value lines of an entity's non-empty custom values, active definitions only. */
export function CustomFieldList({ entity, values }: { entity: CustomFieldEntityValue; values: Record<string, unknown> | null | undefined }) {
  const { i18n } = useTranslation('common');
  const shown = customFieldPairs(useCustomFieldDefinitions(entity) ?? [], values, i18n.language as LocaleValue);
  if (shown.length === 0) return null;
  return (
    <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      {shown.map(({ key, label, value }) => (
        <div key={key} className="flex gap-2">
          <dt className="font-semibold text-ink">{label}:</dt>
          <dd className="min-w-0 text-ink"><bdi>{value}</bdi></dd>
        </div>
      ))}
    </dl>
  );
}
