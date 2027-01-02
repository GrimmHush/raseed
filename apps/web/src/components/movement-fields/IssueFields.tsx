import { useTranslation } from 'react-i18next';
import { ERROR_CODES, ProjectListKind, type HideableIssueField, type ProjectListKindValue } from '@raseed/shared';
import type { ProjectListEntry, ProjectLists } from '../../api/queries';
import { useErrorText } from '../../auth/formErrors';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';
import { SelectField } from '../ui/SelectField';

export type TagField = 'block' | 'floor' | 'apartment' | 'element' | 'supervisor';
export type Tags = Record<TagField, string>;
export const NO_TAGS: Tags = { block: '', floor: '', apartment: '', element: '', supervisor: '' };

/** The kinds a project standardises (D-025). Apartment and supervisor stay free text. */
const KIND_OF: Partial<Record<TagField, ProjectListKindValue>> = {
  block: ProjectListKind.BLOCK,
  floor: ProjectListKind.FLOOR,
  element: ProjectListKind.ELEMENT,
};
export const ISSUE_TAGS: readonly TagField[] = ['block', 'floor', 'apartment', 'element', 'supervisor'];

/** The tag a refusal names as not in the project's list, from its code and details (an answer's, or a sync issue's). */
export function refusedTagIn(code: string | null, details: unknown): Partial<Record<TagField, true>> {
  const field = (details as { field?: unknown } | undefined)?.field as TagField;
  return code === ERROR_CODES.TAG_NOT_IN_PROJECT_LIST && ISSUE_TAGS.includes(field) ? { [field]: true } : {};
}

/** The refusals left once one field was changed: the others are still not in their lists. */
export function exceptTag(refused: Partial<Record<TagField, true>>, field: TagField): Partial<Record<TagField, true>> {
  const { [field]: _changed, ...others } = refused;
  return others;
}

/** The list's own spelling of `value`, matched the way the server matches it (ignoring case), or undefined. */
export function listedSpelling(entries: ProjectListEntry[], value: string): string | undefined {
  const wanted = value.trim().toLowerCase();
  return entries.find((entry) => entry.value.toLowerCase() === wanted)?.value;
}

/** Each tag as the server will accept it: a listed value in the list's spelling, everything else as typed. */
export function resolveTags(tags: Tags, lists: ProjectLists | null): Tags {
  const out = { ...tags };
  for (const field of ISSUE_TAGS) {
    const kind = KIND_OF[field];
    const entries = kind && lists ? lists[kind] : [];
    if (entries.length > 0) out[field] = listedSpelling(entries, tags[field]) ?? tags[field];
  }
  return out;
}

interface IssueFieldsProps {
  lists: ProjectLists;
  tags: Tags;
  onChange: (field: TagField, value: string) => void;
  /** Fields the server refused as not in the project's list. */
  refused: Partial<Record<TagField, true>>;
  /** Which tags to offer, in order; the plan line asks for block and element only. */
  fields?: readonly TagField[];
  /** Fields the company hides on the issue entry (D-036); they are not rendered. */
  hiddenIssueFields?: readonly HideableIssueField[];
}

/**
 * Block, floor, apartment, element and supervisor of an issue. A kind whose project list has entries is a select of them; while
 * the list is empty it is free text, as before lists existed (D-025). A value the list does not hold (a correction of
 * an older issue) stays selected and says so, rather than being dropped without a word.
 */
export function IssueFields({ lists, tags, onChange, refused, fields = ISSUE_TAGS, hiddenIssueFields = [] }: IssueFieldsProps) {
  const { t } = useTranslation('movements');
  const { forCode } = useErrorText();
  return (
    <>
      {fields.filter((field) => !hiddenIssueFields.includes(field)).map((field) => {
        const id = `movement-${field}`;
        const label = t(`entry.tags.${field}`);
        const kind = KIND_OF[field];
        const entries = kind ? lists[kind] : [];
        if (entries.length === 0) {
          return (
            <Field key={field} id={id} label={label} error={refused[field] ? forCode('TAG_NOT_IN_PROJECT_LIST') : undefined}>
              <Input className="min-h-11" maxLength={field === 'supervisor' ? 200 : undefined} value={tags[field]} onChange={(event) => onChange(field, event.target.value)} />
            </Field>
          );
        }
        const current = tags[field];
        const listed = listedSpelling(entries, current);
        const notListed = current.trim() !== '' && listed === undefined;
        return (
          <SelectField
            key={field}
            id={id}
            label={label}
            className="min-h-11"
            value={listed ?? current}
            hint={notListed && !refused[field] ? forCode('TAG_NOT_IN_PROJECT_LIST') : undefined}
            error={refused[field] ? forCode('TAG_NOT_IN_PROJECT_LIST') : undefined}
            onChange={(event) => onChange(field, event.target.value)}
          >
            <option value="">{t('entry.tags.none')}</option>
            {notListed && <option value={current}>{current}</option>}
            {entries.map((entry) => <option key={entry.id} value={entry.value}>{entry.value}</option>)}
          </SelectField>
        );
      })}
    </>
  );
}
