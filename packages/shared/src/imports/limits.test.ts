import { describe, expect, it } from 'vitest';
import { ImportKind } from '../enums';
import { createCategorySchema, createItemSchema } from '../schemas/catalog';
import { createAssetSchema, createPlanLineSchema } from '../schemas/m3a';
import { createAdjustmentSchema, createIssueSchema, createReceiptSchema, createReturnFromSiteSchema } from '../schemas/movement';
import { IMPORT_TEMPLATES, type ImportColumn } from './templates';

const uuid = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const mv = { projectId: uuid, itemId: uuid, qty: '1', occurredAt: new Date().toISOString() };
const col = (kind: keyof typeof IMPORT_TEMPLATES, key: string): ImportColumn =>
  IMPORT_TEMPLATES[kind].columns.find((c) => c.key === key)!;

type Probe = (value: string) => boolean;
/** [kind, column key, accepts(value) against the create schema that owns the field] */
const TEXT: [keyof typeof IMPORT_TEMPLATES, string, Probe][] = [
  ['ITEMS', 'nameEn', (v) => createItemSchema.safeParse({ code: 'A', categoryId: uuid, unit: 'u', nameEn: v }).success],
  ['ITEMS', 'nameAr', (v) => createItemSchema.safeParse({ code: 'A', categoryId: uuid, unit: 'u', nameAr: v }).success],
  ['ITEMS', 'code', (v) => createItemSchema.safeParse({ code: v, categoryId: uuid, unit: 'u', nameEn: 'n' }).success],
  ['ITEMS', 'category', (v) => createCategorySchema.safeParse({ nameEn: v }).success],
  ['ITEMS', 'unit', (v) => createItemSchema.safeParse({ code: 'A', categoryId: uuid, unit: v, nameEn: 'n' }).success],
  ['ITEMS', 'dimensions', (v) => createItemSchema.safeParse({ code: 'A', categoryId: uuid, unit: 'u', nameEn: 'n', dimensions: v }).success],
  ['ITEMS', 'notes', (v) => createItemSchema.safeParse({ code: 'A', categoryId: uuid, unit: 'u', nameEn: 'n', notes: v }).success],
  ['ASSETS', 'name', (v) => createAssetSchema.safeParse({ name: v, unitPrice: '1', totalQty: 1 }).success],
  ['ASSETS', 'category', (v) => createAssetSchema.safeParse({ name: 'n', unitPrice: '1', totalQty: 1, category: v }).success],
  ['ASSETS', 'notes', (v) => createAssetSchema.safeParse({ name: 'n', unitPrice: '1', totalQty: 1, notes: v }).success],
  ['PLAN_LINES', 'block', (v) => createPlanLineSchema.safeParse({ projectId: uuid, itemId: uuid, plannedQty: '1', block: v }).success],
  ['PLAN_LINES', 'element', (v) => createPlanLineSchema.safeParse({ projectId: uuid, itemId: uuid, plannedQty: '1', element: v }).success],
  ['MOVEMENTS', 'supplier', (v) => createReceiptSchema.safeParse({ ...mv, supplier: v }).success],
  ['MOVEMENTS', 'docNo', (v) => createReceiptSchema.safeParse({ ...mv, docNo: v }).success],
  ['MOVEMENTS', 'block', (v) => createIssueSchema.safeParse({ ...mv, block: v }).success],
  ['MOVEMENTS', 'floor', (v) => createIssueSchema.safeParse({ ...mv, floor: v }).success],
  ['MOVEMENTS', 'apartment', (v) => createIssueSchema.safeParse({ ...mv, apartment: v }).success],
  ['MOVEMENTS', 'element', (v) => createIssueSchema.safeParse({ ...mv, element: v }).success],
  ['MOVEMENTS', 'supervisor', (v) => createIssueSchema.safeParse({ ...mv, supervisor: v }).success],
  // `note` carries a return note (500) or an adjustment reason (1000): the column must fit the tighter one.
  ['MOVEMENTS', 'note', (v) => createReturnFromSiteSchema.safeParse({ ...mv, returnReason: 'OTHER', returnNote: v }).success],
];

describe('template limits match the create schemas', () => {
  it.each(TEXT)('%s.%s max', (kind, key, accepts) => {
    const c = col(kind, key);
    expect(c.max, `${kind}.${key} needs a max`).toBeDefined();
    expect(accepts('x'.repeat(c.max!))).toBe(true);
    expect(accepts('x'.repeat(c.max! + 1))).toBe(false);
  });

  it('the adjustment reason holds the note column', () => {
    const max = col('MOVEMENTS', 'note').max!;
    expect(createAdjustmentSchema.safeParse({ ...mv, direction: 'IN', reason: 'x'.repeat(max) }).success).toBe(true);
  });

  const dp = (n: number) => '1.' + '1'.repeat(n);
  const DEC: [keyof typeof IMPORT_TEMPLATES, string, Probe][] = [
    ['ITEMS', 'minQty', (v) => createItemSchema.safeParse({ code: 'A', categoryId: uuid, unit: 'u', nameEn: 'n', minQty: v }).success],
    ['ITEMS', 'm2PerBox', (v) => createItemSchema.safeParse({ code: 'A', categoryId: uuid, unit: 'u', nameEn: 'n', m2PerBox: v }).success],
    ['ASSETS', 'unitPrice', (v) => createAssetSchema.safeParse({ name: 'n', unitPrice: v, totalQty: 1 }).success],
    ['PLAN_LINES', 'plannedQty', (v) => createPlanLineSchema.safeParse({ projectId: uuid, itemId: uuid, plannedQty: v }).success],
    ['MOVEMENTS', 'qty', (v) => createReceiptSchema.safeParse({ ...mv, qty: v }).success],
    ['MOVEMENTS', 'unitPrice', (v) => createReceiptSchema.safeParse({ ...mv, unitPrice: v }).success],
    ['OPENING_BALANCES', 'unitCost', (v) => createAdjustmentSchema.safeParse({ ...mv, direction: 'IN', reason: 'abc', unitCost: v }).success],
  ];
  it.each(DEC)('%s.%s dp', (kind, key, accepts) => {
    const c = col(kind, key);
    expect(accepts(dp(c.dp!))).toBe(true);
    expect(accepts(dp(c.dp! + 1))).toBe(false);
  });

  // itemCode (max 50) is the same field as ITEMS.code, probed above; OPENING_BALANCES qty shares movementBase.qty with MOVEMENTS.qty.
  it('is complete: every text/decimal column with a limit is probed', () => {
    const probed = new Set([...TEXT, ...DEC].map(([k, key]) => `${k}.${key}`));
    for (const kind of Object.values(ImportKind)) {
      for (const c of IMPORT_TEMPLATES[kind].columns) {
        if (c.max !== undefined || c.dp !== undefined) {
          const skip = kind === 'OPENING_BALANCES' && c.key === 'itemCode';
          if (!skip && c.key !== 'itemCode' && !(kind === 'OPENING_BALANCES' && c.key === 'qty')) {
            expect(probed.has(`${kind}.${c.key}`), `${kind}.${c.key}`).toBe(true);
          }
        }
      }
    }
  });
});
