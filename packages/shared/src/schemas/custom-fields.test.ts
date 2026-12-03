import { describe, expect, it } from 'vitest';
import { createFieldDefinitionSchema, updateFieldDefinitionSchema } from '../index';

const base = { entity: 'ITEM', key: 'size_mm', labelEn: 'Size', type: 'TEXT' };
const ok = (v: unknown) => createFieldDefinitionSchema.safeParse(v).success;

describe('createFieldDefinitionSchema (D-035)', () => {
  it('accepts lower snake keys of 1 to 40 characters only', () => {
    expect(ok({ ...base, key: 'size_mm' })).toBe(true);
    expect(ok({ ...base, key: 'a' })).toBe(true);
    expect(ok({ ...base, key: 'a'.repeat(40) })).toBe(true);
    expect(ok({ ...base, key: 'Item_Size' })).toBe(false);
    expect(ok({ ...base, key: '1abc' })).toBe(false);
    expect(ok({ ...base, key: 'a'.repeat(41) })).toBe(false);
  });
  it('needs at least one label', () => {
    expect(ok({ entity: 'ITEM', key: 'brand', type: 'TEXT' })).toBe(false);
    expect(ok({ entity: 'ITEM', key: 'brand', type: 'TEXT', labelEn: '  ' })).toBe(false);
    expect(ok({ entity: 'ITEM', key: 'brand', type: 'TEXT', labelAr: 'العلامة' })).toBe(true);
  });
  it('SELECT needs 1 to 50 distinct trimmed options', () => {
    const select = { ...base, type: 'SELECT' };
    expect(ok({ ...select, options: [] })).toBe(false);
    expect(ok(select)).toBe(false);
    expect(ok({ ...select, options: ['A', 'A'] })).toBe(false);
    expect(ok({ ...select, options: ['A', ' A '] })).toBe(false);
    expect(ok({ ...select, options: ['A', 'B'] })).toBe(true);
    expect(ok({ ...select, options: ['A', ''] })).toBe(false);
    expect(ok({ ...select, options: Array.from({ length: 51 }, (_, i) => `o${i}`) })).toBe(false);
  });
  it('a non-SELECT type carries no options', () => {
    expect(ok({ ...base, options: ['A'] })).toBe(false);
    expect(ok({ ...base, type: 'NUMBER', options: [] })).toBe(true);
  });
});

describe('updateFieldDefinitionSchema', () => {
  it('refuses key, type and entity', () => {
    expect(updateFieldDefinitionSchema.safeParse({ active: false }).success).toBe(true);
    expect(updateFieldDefinitionSchema.safeParse({ key: 'x' }).success).toBe(false);
    expect(updateFieldDefinitionSchema.safeParse({ type: 'TEXT' }).success).toBe(false);
    expect(updateFieldDefinitionSchema.safeParse({ entity: 'ITEM' }).success).toBe(false);
  });
});
