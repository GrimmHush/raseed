import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES } from '@raseed/shared';
import { ApiError } from '../api/client';

/** What this module reads of a zod issue (its `code` and, for a limit, the limit and what it counts). */
interface Issue {
  path: PropertyKey[];
  message: string;
  code?: string;
  origin?: string;
  format?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
}

/** Fields whose emptiness has its own sentence (errors.json, issue.need). */
const NEEDS = ['companyName', 'name', 'email', 'identifier', 'password', 'currentPassword', 'value', 'recoveryCode', 'reference', 'note'];
/** What a field holds, by its schema name, for a refusal that says only "not in the right form". */
const KIND: Partial<Record<string, string>> = {
  phone: 'phone', email: 'email', code: 'code', country: 'country', recoveryCode: 'invalid',
  qty: 'whole', totalQty: 'whole', amountKes: 'whole', days: 'whole',
  plannedQty: 'positive', unitPrice: 'number', unitCost: 'number', minQty: 'number',
  issuedAt: 'date', returnedAt: 'date', paidAt: 'date', expectedReturn: 'date',
};
/** A minimum this short only means "fill it in", so the sentence is the empty field's (which names the two letters where they matter). */
const FILL_IN_UP_TO = 3;

/** The errors.json key (and its limit) that says what to do about one zod issue. M32 ruling 6: never a bare "check this". */
function issueKey(field: string, issue: Issue): [string, Record<string, string>?] {
  const need = NEEDS.includes(field) ? `issue.need.${field}` : 'issue.empty';
  const kind = KIND[field];
  switch (issue.code) {
    case 'invalid_type':
      return [kind ? `issue.${kind}` : need];
    case 'invalid_value':
      return ['issue.choose'];
    case 'too_small':
      if (issue.origin === 'string') {
        if (field === 'name' && issue.minimum === 2) return ['issue.need.name2'];
        return Number(issue.minimum) <= FILL_IN_UP_TO ? [need] : ['issue.short', { min: String(issue.minimum) }];
      }
      return Number(issue.minimum) === 0 && kind === 'whole' ? ['issue.positive'] : ['issue.low', { min: String(issue.minimum) }];
    case 'too_big':
      if (issue.origin === 'array') return ['issue.many', { max: String(issue.maximum) }];
      return [issue.origin === 'string' ? 'issue.long' : 'issue.high', { max: String(issue.maximum) }];
    default: {
      // The shared schemas' own refusals, told apart by their words (formErrors.test pins them to the schemas).
      if (issue.message === 'Cannot be in the future') return ['issue.future'];
      if (issue.message === 'Must be greater than zero') return ['issue.positive'];
      const places = /at most (\d+) places/.exec(issue.message)?.[1];
      if (places) return ['issue.places', { max: places }];
      return [`issue.${issue.format === 'email' ? 'email' : (kind ?? 'invalid')}`];
    }
  }
}

/** A field a server 422 named: a dotted zod path and the zod issue code. No message text is ever sent. */
export interface ServerField { path: string; code: string }

/** Where an item-form error can be shown. `names` is the pair of names taken together. */
export const SHOWN_FIELDS = ['code', 'nameEn', 'nameAr', 'names', 'categoryId', 'unit', 'minQty', 'dimensions', 'pcsPerBox', 'm2PerBox', 'imageUrl', 'notes'] as const;
export type ShownField = (typeof SHOWN_FIELDS)[number];
export type FieldErrors = Partial<Record<ShownField, string>>;

/**
 * Turns the fields a 422 named (from the server, or from the shared schema client-side: same
 * shape) into text against the fields the form shows.
 *
 * "Needs a name" is raised under the path `nameEn` whichever name was cleared, with the issue
 * code `custom` (a refine on create, the database CHECK on update). It belongs to the pair, so it
 * is shown once for both. Any other issue on a name is about that name alone.
 *
 * `forIssue` supplies the specific text for a field and zod issue code (the same mapper serves blur, submit and a
 * server 422); it returns undefined for a code it has no text for, which shows `generic`.
 *
 * Returns an empty object when nothing named is a field the form shows; the caller then needs a
 * form-level message, because a form that highlights nothing looks like a dead button.
 */
export function itemFieldErrors(
  fields: ServerField[],
  text: { names: string; generic: string; forIssue?: (field: ShownField, code: string) => string | undefined },
): FieldErrors {
  const out: FieldErrors = {};
  for (const { path, code } of fields) {
    const head = path.split('.')[0] ?? '';
    const key = head === 'nameEn' && code === 'custom' ? 'names' : head;
    if (!(SHOWN_FIELDS as readonly string[]).includes(key)) continue;
    const field = key as ShownField;
    // A field with no specific text for this issue falls back to the generic one, so the caller needs no per-code list.
    out[field] ??= field === 'names' ? text.names : (text.forIssue?.(field, code) ?? text.generic);
  }
  return out;
}

/**
 * The fields a server 422 names, or an empty list. An empty list is a real case, not an
 * oversight: a 422 raised from a database constraint instead of from zod need not name any, so
 * the caller must have a form-level message for it.
 */
export function serverFields(error: unknown): ServerField[] {
  if (!(error instanceof ApiError) || error.status !== 422) return [];
  const fields = (error.details as { fields?: unknown } | undefined)?.fields;
  if (!Array.isArray(fields)) return [];
  return fields.filter(
    (f): f is ServerField => typeof f === 'object' && f !== null && typeof f.path === 'string' && typeof f.code === 'string',
  );
}

/**
 * Turns API failures and zod issues into user-facing text by looking the stable
 * code up in errors.json. Messages from the API are never displayed.
 */
export function useErrorText() {
  const { t, i18n } = useTranslation('errors');

  /** Unknown codes degrade to the generic message rather than showing a raw key. */
  const forCode = useCallback(
    (code: string) => (i18n.exists(`errors:${code}`) ? t(code) : t(ERROR_CODES.INTERNAL)),
    [t, i18n],
  );

  /**
   * M15 (C9, D-127): the short reference for a request id (its first 8 characters), to follow INTERNAL's text, so support
   * can find the server log line and the error report. Empty without an id.
   */
  const referenceFor = useCallback(
    (requestId: string | undefined) => (requestId ? t('reference', { id: requestId.slice(0, 8) }) : ''),
    [t],
  );

  /** Whether a code is shown as INTERNAL's text: INTERNAL itself, or a code with no text of its own. */
  const showsAsInternal = useCallback(
    (code: string) => code === ERROR_CODES.INTERNAL || !i18n.exists(`errors:${code}`),
    [i18n],
  );

  /** A failure shown as INTERNAL's text, from an API answer with a request id, carries the reference. */
  const forError = useCallback(
    (error: unknown) => {
      const code = error instanceof ApiError ? error.code : ERROR_CODES.INTERNAL;
      const text = forCode(code);
      const requestId = error instanceof ApiError ? error.requestId : undefined;
      if (!requestId || !showsAsInternal(code)) return text;
      return `${text} ${referenceFor(requestId)}`;
    },
    [forCode, showsAsInternal, referenceFor],
  );

  /** First issue per field, as what to do about it. A schema message that is itself an error code (CONTACT_REQUIRED) is used. */
  const forIssues = useCallback(
    (issues: Issue[]): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const issue of issues) {
        const field = String(issue.path[0] ?? 'form');
        if (field in out) continue;
        out[field] = i18n.exists(`errors:${issue.message}`)
          ? t(issue.message)
          : t(...issueKey(field, issue));
      }
      return out;
    },
    [t, i18n],
  );

  return { forCode, forError, forIssues, referenceFor, showsAsInternal };
}

/**
 * The per-key refusals of a 422 CUSTOM_FIELD_INVALID (details.fields: [{ key, reason }]), or an empty list for any
 * other failure. The reason is looked up under `common:customFields.reason.*` by the inputs.
 */
export function customFieldIssues(error: unknown): { key: string; reason: string }[] {
  return error instanceof ApiError ? customFieldIssuesIn(error.code, error.details) : [];
}

/** The same, from a refusal kept as its code and details (a sync issue). */
export function customFieldIssuesIn(code: string, details: unknown): { key: string; reason: string }[] {
  if (code !== ERROR_CODES.CUSTOM_FIELD_INVALID) return [];
  const fields = (details as { fields?: unknown } | undefined)?.fields;
  if (!Array.isArray(fields)) return [];
  return fields.filter(
    (f): f is { key: string; reason: string } => typeof f === 'object' && f !== null && typeof f.key === 'string' && typeof f.reason === 'string',
  );
}
