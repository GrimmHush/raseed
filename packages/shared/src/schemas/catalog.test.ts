import { describe, expect, it } from 'vitest';
import { createItemSchema } from './catalog';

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
});
