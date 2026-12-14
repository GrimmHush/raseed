import { describe, expect, it } from 'vitest';
import { updateCategorySchema, updateItemSchema } from './catalog';
import { updateCompanySchema, upsertItemMinSchema } from './m3a';
import { updateProjectSchema } from './project';

const uuid = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';

/** M15 (O8, D-128): the optional edit version on the five covered saves. */
describe('version on the covered update schemas', () => {
  const schemas = [
    ['updateItemSchema', updateItemSchema, {}],
    ['updateCategorySchema', updateCategorySchema, {}],
    ['updateCompanySchema', updateCompanySchema, {}],
    ['updateProjectSchema', updateProjectSchema, {}],
    ['upsertItemMinSchema', upsertItemMinSchema, { projectId: uuid, itemId: uuid, minQty: '1' }],
  ] as const;

  it.each(schemas)('%s keeps it optional and takes a whole number from 0 to the int4 maximum', (_name, schema, base) => {
    expect(schema.safeParse(base).success).toBe(true);
    expect((schema.parse(base) as { version?: number }).version).toBeUndefined();
    for (const version of [0, 7, 2_147_483_647]) {
      expect((schema.parse({ ...base, version }) as { version?: number }).version).toBe(version);
    }
    for (const version of [-1, 1.5, 2_147_483_648, '3', null]) {
      expect(schema.safeParse({ ...base, version }).success).toBe(false);
    }
  });
});
