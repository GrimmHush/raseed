import { z } from 'zod';
import {
  CustomFieldEntity,
  CustomFieldType,
  type CustomFieldEntityValue,
  type CustomFieldTypeValue,
} from '../enums';

/** HANDOVER section 9 / D-035: at most this many definitions per (company, entity), active or not. */
export const MAX_FIELD_DEFINITIONS = 50;
const MAX_OPTIONS = 50;

const entityEnum = z.enum(Object.values(CustomFieldEntity) as [CustomFieldEntityValue, ...CustomFieldEntityValue[]]);
const typeEnum = z.enum(Object.values(CustomFieldType) as [CustomFieldTypeValue, ...CustomFieldTypeValue[]]);

export const fieldKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

/** A label is trimmed; a blank one counts as absent, so "at least one label" is judged on what is left. */
// `abort: true` on a check before a transform: zod 3 made that failure fatal, which skipped the object's refines
// (the label check beside an over-long label). zod 4 would run them on the untransformed value.
const labelField = z
  .string()
  .max(100, { abort: true })
  .transform((v) => v.trim())
  .transform((v) => (v === '' ? undefined : v))
  .optional();

/** On update a blank label clears it (null); absent leaves it alone. */
const updateLabelField = z
  .string()
  .max(100, { abort: true })
  .transform((v) => {
    const t = v.trim();
    return t === '' ? null : t;
  })
  .nullable()
  .optional();

const optionList = z.array(z.string().trim().min(1).max(100)).max(MAX_OPTIONS);

/** A SELECT's options: 1 to 50 distinct (after trimming) values. Anything else carries none. */
export function optionsProblem(type: CustomFieldTypeValue, options: readonly string[]): boolean {
  if (type !== CustomFieldType.SELECT) return options.length > 0;
  return options.length < 1 || new Set(options).size !== options.length;
}

export const createFieldDefinitionSchema = z
  .object({
    entity: entityEnum,
    key: fieldKeySchema,
    labelEn: labelField,
    labelAr: labelField,
    type: typeEnum,
    required: z.boolean().optional(),
    options: optionList.optional(),
    sortOrder: z.number().int().min(0).max(100000).optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.labelEn && !v.labelAr) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['labelEn'], message: 'A label is required' });
    }
    if (optionsProblem(v.type, v.options ?? [])) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: 'Invalid options for this type' });
    }
  });
export type CreateFieldDefinitionInput = z.infer<typeof createFieldDefinitionSchema>;

/**
 * Key, type and entity are immutable and refused (strict). `options` is checked against the
 * stored type by the service: the schema cannot know it.
 */
export const updateFieldDefinitionSchema = z
  .object({
    labelEn: updateLabelField,
    labelAr: updateLabelField,
    required: z.boolean().optional(),
    options: optionList.optional(),
    active: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(100000).optional(),
  })
  .strict();
export type UpdateFieldDefinitionInput = z.infer<typeof updateFieldDefinitionSchema>;

export const fieldDefinitionQuerySchema = z.object({ entity: entityEnum });
export type FieldDefinitionQuery = z.infer<typeof fieldDefinitionQuerySchema>;

export interface FieldDefinitionDto {
  id: string;
  entity: CustomFieldEntityValue;
  key: string;
  labelEn: string | null;
  labelAr: string | null;
  type: CustomFieldTypeValue;
  required: boolean;
  options: string[];
  active: boolean;
  sortOrder: number;
}
