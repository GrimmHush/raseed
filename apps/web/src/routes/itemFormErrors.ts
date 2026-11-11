import type { ServerField } from '../auth/formErrors';

/** Where an item-form error can be shown. `names` is the pair of names taken together. */
export const SHOWN_FIELDS = ['code', 'nameEn', 'nameAr', 'names', 'categoryId', 'unit', 'minQty'] as const;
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
 * Returns an empty object when nothing named is a field the form shows; the caller then needs a
 * form-level message, because a form that highlights nothing looks like a dead button.
 */
export function itemFieldErrors(fields: ServerField[], text: { names: string; generic: string }): FieldErrors {
  const out: FieldErrors = {};
  for (const { path, code } of fields) {
    const head = path.split('.')[0] ?? '';
    const key = head === 'nameEn' && code === 'custom' ? 'names' : head;
    if (!(SHOWN_FIELDS as readonly string[]).includes(key)) continue;
    out[key as ShownField] ??= key === 'names' ? text.names : text.generic;
  }
  return out;
}
