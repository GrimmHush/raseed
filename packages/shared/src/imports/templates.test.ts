import { describe, expect, it } from 'vitest';
import { ImportKind, MovementImportType, type ImportKindValue } from '../enums';
import type { ImportCell } from './cell';
import { parseImportBool } from './parse-bool';
import { parseImportDate } from './parse-date';
import { parseImportDecimal } from './parse-decimal';
import { bilingualCustomHeader, bilingualHeader, EXAMPLE_MARKER, IMPORT_TEMPLATES, matchHeader, MOVEMENT_IMPORT_TYPE_LABELS } from './templates';

const kinds = Object.values(ImportKind) as ImportKindValue[];

describe('IMPORT_TEMPLATES', () => {
  it('has a template per kind, with unique keys and both labels', () => {
    expect(Object.keys(IMPORT_TEMPLATES).sort()).toEqual([...kinds].sort());
    for (const kind of kinds) {
      const t = IMPORT_TEMPLATES[kind];
      expect(t.kind).toBe(kind);
      const keys = t.columns.map((c) => c.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const c of t.columns) {
        expect(c.labelEn.length).toBeGreaterThan(0);
        expect(c.labelAr).toMatch(/[\u0600-\u06FF]/);
        expect(c.helpEn.length).toBeGreaterThan(0);
        expect(c.helpAr).toMatch(/[\u0600-\u06FF]/);
      }
    }
  });

  it('follows the D-041 column lists', () => {
    const keys = (k: ImportKindValue) => IMPORT_TEMPLATES[k].columns.map((c) => c.key);
    const req = (k: ImportKindValue) => IMPORT_TEMPLATES[k].columns.filter((c) => c.required).map((c) => c.key);
    expect(keys('ITEMS')).toEqual([
      'code', 'nameEn', 'nameAr', 'category', 'unit', 'minQty', 'tracksExpiry', 'dimensions', 'pcsPerBox', 'm2PerBox', 'notes',
    ]);
    expect(req('ITEMS')).toEqual(['code', 'category', 'unit']);
    expect(keys('OPENING_BALANCES')).toEqual(['itemCode', 'qty', 'unitCost', 'date']);
    expect(req('OPENING_BALANCES')).toEqual(['itemCode', 'qty', 'unitCost']);
    expect(keys('MOVEMENTS')).toEqual([
      'date', 'type', 'itemCode', 'qty', 'unitPrice', 'supplier', 'docNo', 'expiryDate', 'block', 'floor', 'apartment',
      'element', 'supervisor', 'returnReason', 'note',
    ]);
    expect(req('MOVEMENTS')).toEqual(['date', 'type', 'itemCode', 'qty']);
    expect(keys('ASSETS')).toEqual(['name', 'category', 'unitPrice', 'totalQty', 'serialNumbers', 'notes']);
    expect(req('ASSETS')).toEqual(['name', 'unitPrice', 'totalQty']);
    expect(keys('PLAN_LINES')).toEqual(['itemCode', 'block', 'element', 'plannedQty']);
    expect(req('PLAN_LINES')).toEqual(['itemCode', 'plannedQty']);
    expect(IMPORT_TEMPLATES.ITEMS.needsProject).toBe(false);
    expect(IMPORT_TEMPLATES.ASSETS.needsProject).toBe(false);
    expect(IMPORT_TEMPLATES.OPENING_BALANCES.needsProject).toBe(true);
    expect(IMPORT_TEMPLATES.MOVEMENTS.needsProject).toBe(true);
    expect(IMPORT_TEMPLATES.PLAN_LINES.needsProject).toBe(true);
  });

  it('every example parses under its own column type', () => {
    for (const kind of kinds) {
      for (const c of IMPORT_TEMPLATES[kind].columns) {
        const cell: ImportCell = { t: 's', v: c.example };
        const where = `${kind}.${c.key} = ${c.example}`;
        if (c.example === '') {
          expect(c.required, where).toBe(false); // an optional column's example may be blank
          continue;
        }
        if (c.type === 'decimal') expect(parseImportDecimal(cell, c.dp ?? 3).ok, where).toBe(true);
        else if (c.type === 'int') expect(parseImportDecimal(cell, 0).ok, where).toBe(true);
        else if (c.type === 'date') expect(parseImportDate(cell, { date1904: false }).ok, where).toBe(true);
        else if (c.type === 'bool') expect(parseImportBool(cell), where).not.toBeNull();
        else if (c.type === 'enum') expect(c.enumValues, where).toContain(c.example);
        else if (c.max !== undefined) expect(c.example.length, where).toBeLessThanOrEqual(c.max);
        if (c.required) expect(c.example, where).not.toBe('');
      }
    }
  });
});

describe('matchHeader', () => {
  const items = IMPORT_TEMPLATES.ITEMS;
  it('matches the bilingual header, either label and the key', () => {
    const code = items.columns[0]!;
    expect(bilingualHeader(code)).toBe('رمز الصنف / Item code *');
    expect(matchHeader('رمز الصنف / Item code *', items, [])).toBe('code');
    expect(matchHeader('  ITEM CODE ', items, [])).toBe('code');
    expect(matchHeader('item code', items, [])).toBe('code');
    expect(matchHeader('code', items, [])).toBe('code');
    expect(matchHeader('رمز الصنف', items, [])).toBe('code');
    expect(matchHeader('Notes', items, [])).toBe('notes');
    expect(matchHeader('\u200Fرمز الصنف / Item code *', items, [])).toBe('code');
    expect(matchHeader('رمز الصنف / Item code *\u200F', items, [])).toBe('code');
    expect(matchHeader('رمز الصنف / Item code\u200F *', items, [])).toBe('code');
    expect(matchHeader('Item\u00A0code\u200E', items, [])).toBe('code');
    expect(matchHeader('bogus', items, [])).toBeNull();
    expect(matchHeader('', items, [])).toBeNull();
  });

  it('every column matches by its own bilingual header in every template', () => {
    for (const kind of kinds) {
      for (const c of IMPORT_TEMPLATES[kind].columns) {
        expect(matchHeader(bilingualHeader(c), IMPORT_TEMPLATES[kind], [])).toBe(c.key);
      }
    }
  });

  it('matches custom fields by bracketed key or either label', () => {
    const defs = [
      { key: 'colour', labelEn: 'Colour', labelAr: 'اللون' },
      { key: 'batch', labelEn: 'Batch', labelAr: '' },
    ];
    expect(bilingualCustomHeader(defs[0]!)).toBe('اللون / Colour [colour]');
    expect(matchHeader('اللون / Colour [colour]', items, defs)).toBe('colour');
    expect(matchHeader('Colour', items, defs)).toBe('colour');
    expect(matchHeader('اللون', items, defs)).toBe('colour');
    expect(matchHeader('x / y [colour]', items, defs)).toBe('colour');
    expect(matchHeader(bilingualCustomHeader(defs[1]!), items, defs)).toBe('batch');
    expect(matchHeader('Batch', items, defs)).toBe('batch');
    expect(matchHeader('[nope]', items, defs)).toBeNull();
  });

  it('built-in columns win over a custom label with the same text', () => {
    expect(matchHeader('Notes', items, [{ key: 'n2', labelEn: 'Notes', labelAr: '' }])).toBe('notes');
  });

  it('exports the example marker', () => {
    expect(EXAMPLE_MARKER).toBe('EXAMPLE / مثال');
  });

  it('names every importable movement type in en and ar, each name naming one type', () => {
    expect(Object.keys(MOVEMENT_IMPORT_TYPE_LABELS).sort()).toEqual(Object.values(MovementImportType).sort());
    const owner = new Map<string, string>();
    for (const [code, l] of Object.entries(MOVEMENT_IMPORT_TYPE_LABELS)) {
      for (const name of new Set([code, l.en, l.ar].map((n) => n.toLowerCase()))) {
        expect(owner.get(name) ?? code).toBe(code);
        owner.set(name, code);
      }
    }
    for (const l of Object.values(MOVEMENT_IMPORT_TYPE_LABELS)) expect(l.ar).toMatch(/^[؀-ۿ ]+$/);
  });
});
