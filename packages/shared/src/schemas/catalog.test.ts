import { describe, expect, it } from 'vitest';
import { createItemSchema, updateCategorySchema, updateItemSchema } from './catalog';

const uuid = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const base = { code: ' cement-01 ', nameEn: 'Cement', categoryId: uuid, unit: 'bag' };

describe('createItemSchema', () => {
  it('trims and uppercases the code so the unique index sees one spelling', () => {
    expect(createItemSchema.parse(base).code).toBe('CEMENT-01');
  });
  it('requires at least one of nameEn and nameAr', () => {
    const { nameEn: _drop, ...noName } = base;
    expect(createItemSchema.safeParse(noName).success).toBe(false);
    expect(createItemSchema.safeParse({ ...noName, nameEn: '   ' }).success).toBe(false);
    expect(createItemSchema.safeParse({ ...noName, nameAr: 'x' }).success).toBe(true);
  });
  it('accepts an http(s) imageUrl and rejects other schemes', () => {
    const url = (imageUrl: string) => createItemSchema.safeParse({ ...base, imageUrl });
    expect(url(' https://example.com/a.png ').success).toBe(true);
    expect(url('javascript:alert(1)').success).toBe(false);
    expect(url('data:text/html,x').success).toBe(false);
    expect(url('not a url').success).toBe(false);
  });
  it('rejects zero square metres per box', () => {
    expect(createItemSchema.safeParse({ ...base, m2PerBox: '0' }).success).toBe(false);
    expect(createItemSchema.safeParse({ ...base, m2PerBox: '1.44' }).success).toBe(true);
  });
  it('lets an update carry a code, normalised the same way as a create', () => {
    // The code is editable until the first movement (HANDOVER 7.1); the service enforces the cutoff.
    expect(updateItemSchema.parse({ code: ' cement-02 ' }).code).toBe('CEMENT-02');
    expect(updateItemSchema.safeParse({ code: '   ' }).success).toBe(false);
  });
  it('treats a blank or null name on an update as clearing it, and an absent name as unchanged', () => {
    // createItemSchema reads blank as "not provided"; on a PATCH that would make a name impossible to
    // remove. The database CHECK (items_has_a_name) decides whether the resulting row still has one.
    expect(updateItemSchema.parse({ nameEn: '  ' }).nameEn).toBeNull();
    expect(updateItemSchema.parse({ nameAr: null }).nameAr).toBeNull();
    expect(updateItemSchema.parse({ nameEn: ' Cement ' }).nameEn).toBe('Cement');
    expect('nameEn' in updateItemSchema.parse({ unit: 'bag' })).toBe(false);
    expect(updateCategorySchema.parse({ nameAr: '' }).nameAr).toBeNull();
    expect(updateCategorySchema.parse({ nameEn: 'Steel' }).nameEn).toBe('Steel');
  });
  it('treats a null minQty on an update as clearing it, and an absent one as unchanged', () => {
    // Optional-but-not-nullable would make a minimum impossible to remove: the user blanks the field,
    // saves, and the old value silently stays.
    expect(updateItemSchema.parse({ minQty: null }).minQty).toBeNull();
    expect(updateItemSchema.parse({ minQty: '5' }).minQty).toBe('5');
    expect('minQty' in updateItemSchema.parse({ unit: 'bag' })).toBe(false);
    // Still a real decimal when present: null is the only way to clear, not a blank string.
    expect(updateItemSchema.safeParse({ minQty: '' }).success).toBe(false);
    expect(updateItemSchema.safeParse({ minQty: '-1' }).success).toBe(false);
    // A create has nothing to clear.
    expect(createItemSchema.safeParse({ ...base, minQty: null }).success).toBe(false);
  });
});
