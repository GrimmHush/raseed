import { z } from 'zod';
import { ERROR_CODES } from '../errors';
import { QTY_DP } from '../money';
import { decimalString, positiveDecimalString } from './decimal';
import { editVersion } from './edit-version';

// `abort: true` on a check before a transform: zod 3 made that failure fatal, which skipped the object's refines
// (a name check beside a missing code). zod 4 would run them on the untransformed value.

/** Blank after trimming means "not provided", so a cleared form field is not a name. */
const optionalName = z
  .string()
  .trim()
  .max(120, { abort: true })
  .transform((v) => (v === '' ? undefined : v))
  .optional();

const hasAName = (v: { nameEn?: string | undefined; nameAr?: string | undefined }) =>
  Boolean(v.nameEn ?? v.nameAr);
// HANDOVER section 7.1 "at least one required" -- surfaces as VALIDATION_FAILED.
const nameRequired = { message: ERROR_CODES.VALIDATION_FAILED, path: ['nameEn'] };

export const createCategorySchema = z
  .object({ nameEn: optionalName, nameAr: optionalName })
  .refine(hasAName, nameRequired);
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

/**
 * On a PATCH a blank or null name means "clear it", where a create reads blank as "not provided":
 * otherwise a wrong name could never be removed. Whether the row still has a name is for the
 * database CHECK (categories_has_a_name / items_has_a_name) to say; a partial update cannot see
 * the stored values.
 */
const clearableName = z
  .string()
  .trim()
  .max(120, { abort: true })
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

const clearableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { abort: true })
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const updateCategorySchema = z.object({ nameEn: clearableName, nameAr: clearableName, version: editVersion });
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

// Uppercased and trimmed here so 'cement-01' and 'CEMENT-01' cannot both exist:
// the uniqueness index is on the stored value, and normalising at the boundary is
// what makes the index mean what the client expects.
const codeField = z
  .string()
  .trim()
  .min(1, { abort: true })
  .max(50, { abort: true })
  .transform((v) => v.toUpperCase());

// A key over 100 characters is `too_big` on that key, as zod 3 reported it; zod 4's key schema would say `invalid_key`.
export const customFieldsSchema = z
  .record(z.string(), z.union([z.string().max(1000), z.null()]))
  .superRefine((r, ctx) => {
    for (const key of Object.keys(r)) {
      if (key.length > 100) ctx.addIssue({ code: 'too_big', origin: 'string', maximum: 100, inclusive: true, input: key, path: [key] });
    }
  })
  .refine((r) => Object.keys(r).length <= 50, { message: 'Too many custom fields' });

// M1 has no upload endpoint or object storage, so a client supplies a URL. http(s) only:
// z.string().url() alone would accept javascript: and data: URLs a UI might render.
const imageUrlField = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine((v) => /^https?:\/\//i.test(v), { message: 'Must be an http(s) URL' });

const itemFields = {
  nameEn: optionalName,
  nameAr: optionalName,
  categoryId: z.string().uuid(),
  unit: z.string().trim().min(1).max(30),
  minQty: decimalString(QTY_DP).optional(),
  tracksExpiry: z.boolean().optional(),
  dimensions: z.string().trim().max(120).optional(),
  pcsPerBox: z.number().int().positive().max(100_000).optional(),
  m2PerBox: positiveDecimalString(QTY_DP).optional(),
  imageUrl: imageUrlField.optional(),
  notes: z.string().trim().max(2000).optional(),
  customFields: customFieldsSchema.optional(),
};

export const createItemSchema = z
  .object({ code: codeField, ...itemFields })
  .refine(hasAName, nameRequired);
export type CreateItemInput = z.infer<typeof createItemSchema>;

// `code` is editable until the first movement (HANDOVER 7.1); the service refuses it after,
// inside the transaction. No name refine: a partial update cannot know the stored names.
export const updateItemSchema = z
  .object(itemFields)
  .partial()
  .extend({
    code: codeField.optional(),
    // null clears it, like a name: optional-but-not-nullable made a minimum impossible to remove.
    minQty: decimalString(QTY_DP).nullable().optional(),
    // M38 (D-237): null clears these too; a blank text is nothing written.
    dimensions: clearableText(120),
    pcsPerBox: itemFields.pcsPerBox.unwrap().nullable().optional(),
    m2PerBox: positiveDecimalString(QTY_DP).nullable().optional(),
    imageUrl: imageUrlField.nullable().optional(),
    notes: clearableText(2000),
    nameEn: clearableName,
    nameAr: clearableName,
    active: z.boolean().optional(),
    version: editVersion,
  });
export type UpdateItemInput = z.infer<typeof updateItemSchema>;

export const itemQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  categoryId: z.string().uuid().optional(),
  // Query strings: only the literal words count, so '0' or 'yes' fail loudly.
  /** M38 (D-237): only items the low-stock alert names, in the projects the caller reaches. */
  belowMin: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  active: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ItemQuery = z.infer<typeof itemQuerySchema>;
