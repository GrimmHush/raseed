import { CustomFieldType, calendarDay, ownField, type FieldDefinitionDto } from '@raseed/shared';

export type CustomFieldReason = 'UNKNOWN' | 'REQUIRED' | 'TYPE' | 'OPTION';
export interface CustomFieldError {
  key: string;
  reason: CustomFieldReason;
}

/** A plain decimal string (D-035): optional minus, up to 15 digits, up to 6 decimals. No separators, no exponent. */
const NUMBER = /^-?\d{1,15}(\.\d{1,6})?$/;

function typeError(def: FieldDefinitionDto, value: string): CustomFieldReason | null {
  switch (def.type) {
    case CustomFieldType.NUMBER:
      return NUMBER.test(value) ? null : 'TYPE';
    case CustomFieldType.DATE:
      return calendarDay.safeParse(value).success ? null : 'TYPE';
    case CustomFieldType.SELECT:
      return def.options.includes(value) ? null : 'OPTION';
    default:
      return null;
  }
}

/**
 * Holds custom field values to the ACTIVE definitions of one entity (D-035). Pure.
 * - A key without an active definition is UNKNOWN (an inactive one included).
 * - `''`, whitespace and null mean "no value" and are dropped; a required field must then be present.
 * - Update mode with `values === undefined` leaves the stored object alone and checks nothing, so a
 *   field made required later does not block an unrelated edit. Any other call replaces the active
 *   fields wholesale and keeps stored values whose definition is no longer active.
 */
export function validateCustomFields(
  allDefs: readonly FieldDefinitionDto[],
  values: Record<string, string | null> | undefined,
  opts: { mode: 'create' | 'update'; stored?: Record<string, unknown> | null },
): { values: Record<string, unknown> | null; errors: CustomFieldError[] } {
  if (opts.mode === 'update' && values === undefined) {
    return { values: opts.stored ?? null, errors: [] };
  }
  // Only active definitions are in force, whatever the caller passes.
  const defs = allDefs.filter((d) => d.active);
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const errors: CustomFieldError[] = [];
  const cleaned: Record<string, string> = {};

  for (const [key, raw] of Object.entries(values ?? {})) {
    const def = byKey.get(key);
    if (!def) {
      errors.push({ key, reason: 'UNKNOWN' });
      continue;
    }
    const value = raw === null ? '' : raw.trim();
    if (value === '') continue;
    const reason = typeError(def, value);
    if (reason) errors.push({ key, reason });
    else cleaned[key] = value;
  }
  for (const def of defs) {
    if (def.required && ownField(cleaned, def.key) === undefined && !errors.some((e) => e.key === def.key)) {
      errors.push({ key: def.key, reason: 'REQUIRED' });
    }
  }

  // Stored values of inactive definitions are carried over exactly as stored (legacy shapes included).
  const merged: Record<string, unknown> = {};
  if (opts.mode === 'update') {
    for (const [key, value] of Object.entries(opts.stored ?? {})) {
      if (byKey.has(key) || value === null || value === undefined) continue;
      merged[key] = value;
    }
  }
  Object.assign(merged, cleaned);
  return { values: Object.keys(merged).length === 0 ? null : merged, errors };
}
