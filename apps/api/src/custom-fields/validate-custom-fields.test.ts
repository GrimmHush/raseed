import { CustomFieldEntity, CustomFieldType, type CustomFieldTypeValue, type FieldDefinitionDto } from '@raseed/shared';
import { validateCustomFields } from './validate-custom-fields';

let n = 0;
function def(key: string, type: CustomFieldTypeValue, extra: Partial<FieldDefinitionDto> = {}): FieldDefinitionDto {
  return {
    id: `d${n++}`,
    entity: CustomFieldEntity.ITEM,
    key,
    labelEn: key,
    labelAr: null,
    type,
    required: false,
    options: [],
    active: true,
    sortOrder: 0,
    ...extra,
  };
}
const create = { mode: 'create' } as const;

describe('validateCustomFields', () => {
  it('refuses a key with no active definition: unknown, and inactive (never passed in)', () => {
    const defs = [def('brand', CustomFieldType.TEXT), def('old_inactive', CustomFieldType.TEXT, { active: false })];
    expect(validateCustomFields(defs, { nope: 'x' }, create).errors).toEqual([{ key: 'nope', reason: 'UNKNOWN' }]);
    expect(validateCustomFields(defs, { old_inactive: 'x' }, create).errors).toEqual([
      { key: 'old_inactive', reason: 'UNKNOWN' },
    ]);
  });

  it('requires a required field on create, but not on an update that sends no customFields', () => {
    const defs = [def('brand', CustomFieldType.TEXT, { required: true })];
    expect(validateCustomFields(defs, undefined, create).errors).toEqual([{ key: 'brand', reason: 'REQUIRED' }]);
    expect(validateCustomFields(defs, {}, { mode: 'update', stored: { brand: 'a' } }).errors).toEqual([
      { key: 'brand', reason: 'REQUIRED' },
    ]);
    const kept = validateCustomFields(defs, undefined, { mode: 'update', stored: { other: 'a' } });
    expect(kept).toEqual({ values: { other: 'a' }, errors: [] });
  });

  it('requires a field whose key is "constructor" like any other', () => {
    const defs = [def('constructor', CustomFieldType.TEXT, { required: true })];
    expect(validateCustomFields(defs, {}, create).errors).toEqual([{ key: 'constructor', reason: 'REQUIRED' }]);
    expect(validateCustomFields(defs, { constructor: 'Ali' } as Record<string, string>, create)).toEqual({ values: { constructor: 'Ali' }, errors: [] });
  });

  it('judges NUMBER as a plain decimal string', () => {
    const defs = [def('w', CustomFieldType.NUMBER)];
    expect(validateCustomFields(defs, { w: '1,200.5' }, create).errors).toEqual([{ key: 'w', reason: 'TYPE' }]);
    expect(validateCustomFields(defs, { w: '1200.5' }, create).values).toEqual({ w: '1200.5' });
    expect(validateCustomFields(defs, { w: '1.1234567' }, create).errors).toEqual([{ key: 'w', reason: 'TYPE' }]);
    expect(validateCustomFields(defs, { w: '-3' }, create).values).toEqual({ w: '-3' });
  });

  it('judges DATE as a real calendar day', () => {
    const defs = [def('d', CustomFieldType.DATE)];
    expect(validateCustomFields(defs, { d: '2026-02-30' }, create).errors).toEqual([{ key: 'd', reason: 'TYPE' }]);
    expect(validateCustomFields(defs, { d: '2026-02-28' }, create).errors).toEqual([]);
  });

  it('judges SELECT against its options', () => {
    const defs = [def('g', CustomFieldType.SELECT, { options: ['A', 'B'] })];
    expect(validateCustomFields(defs, { g: 'C' }, create).errors).toEqual([{ key: 'g', reason: 'OPTION' }]);
    expect(validateCustomFields(defs, { g: 'A' }, create).values).toEqual({ g: 'A' });
  });

  it('drops empty and null values', () => {
    const defs = [def('a', CustomFieldType.TEXT), def('b', CustomFieldType.TEXT), def('c', CustomFieldType.TEXT)];
    expect(validateCustomFields(defs, { a: '', b: null, c: 'x' }, create)).toEqual({ values: { c: 'x' }, errors: [] });
    expect(validateCustomFields(defs, { a: '' }, create).values).toBeNull();
  });

  it('on update, keeps stored values of inactive definitions and replaces the active ones', () => {
    const defs = [def('brand', CustomFieldType.TEXT), def('old_inactive', CustomFieldType.TEXT, { active: false })];
    const result = validateCustomFields(defs, { brand: 'z' }, { mode: 'update', stored: { old_inactive: 'x', brand: 'y' } });
    expect(result).toEqual({ values: { old_inactive: 'x', brand: 'z' }, errors: [] });
  });

  it('carries a stored value of an inactive definition over exactly as stored, whatever its shape', () => {
    const defs = [def('old_inactive', CustomFieldType.NUMBER, { active: false })];
    const stored = { old_inactive: 12, flag: true };
    expect(validateCustomFields(defs, {}, { mode: 'update', stored }).values).toEqual({ old_inactive: 12, flag: true });
  });
});
