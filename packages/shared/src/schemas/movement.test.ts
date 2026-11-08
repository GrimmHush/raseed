import { describe, expect, it } from 'vitest';
import {
  createIssueSchema,
  createReceiptSchema,
  returnDetailsSchema,
} from './movement';

const uuid = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const today = new Date().toISOString();
const base = { projectId: uuid, itemId: uuid, qty: '10', occurredAt: today };
const issueBase = { projectId: uuid, itemId: uuid, qty: '10', occurredAt: today };

describe('createReceiptSchema', () => {
  it('rejects a receipt with a non-positive quantity', () => {
    expect(createReceiptSchema.safeParse({ ...base, qty: '0' }).success).toBe(false);
  });
  it('rejects a quantity with more than 3 decimal places', () => {
    expect(createReceiptSchema.safeParse({ ...base, qty: '1.0001' }).success).toBe(false);
  });
  it('accepts a receipt with no unit price (price pending)', () => {
    expect(createReceiptSchema.parse({ ...base, unitPrice: undefined }).unitPrice).toBeUndefined();
  });
  it('accepts a zero unit price, which is a free delivery rather than a missing price', () => {
    expect(createReceiptSchema.parse({ ...base, unitPrice: '0' }).unitPrice).toBe('0');
  });
  it('takes unit prices to 4 places and at most 14 integer digits (Decimal(18,4))', () => {
    expect(createReceiptSchema.safeParse({ ...base, unitPrice: '12.3456' }).success).toBe(true);
    expect(createReceiptSchema.safeParse({ ...base, unitPrice: '12.34567' }).success).toBe(false);
    expect(createReceiptSchema.safeParse({ ...base, unitPrice: '9'.repeat(14) }).success).toBe(true);
    expect(createReceiptSchema.safeParse({ ...base, unitPrice: '9'.repeat(15) }).success).toBe(false);
  });
  it('rejects a quantity that is a JSON number rather than a string', () => {
    expect(createReceiptSchema.safeParse({ ...base, qty: 10 }).success).toBe(false);
  });
  it('rejects exponent notation and signs that dec() would accept', () => {
    for (const qty of ['1e3', '-5', '+5', 'Infinity', '0x10', '']) {
      expect(createReceiptSchema.safeParse({ ...base, qty }).success, qty).toBe(false);
    }
  });
});

describe('createIssueSchema', () => {
  it('accepts a valid issue (positive control for the rejections below)', () => {
    expect(createIssueSchema.safeParse(issueBase).success).toBe(true);
  });
  it('tolerates a few minutes of device clock skew but not more', () => {
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    expect(createIssueSchema.safeParse({ ...issueBase, occurredAt: at(2) }).success).toBe(true);
    expect(createIssueSchema.safeParse({ ...issueBase, occurredAt: at(10) }).success).toBe(false);
  });
  it('rejects an occurredAt in the future', () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    expect(createIssueSchema.safeParse({ ...issueBase, occurredAt: tomorrow }).success).toBe(false);
  });
});

describe('returnDetailsSchema', () => {
  it('requires returnNote when the reason is OTHER', () => {
    expect(returnDetailsSchema.safeParse({ returnReason: 'OTHER' }).success).toBe(false);
    expect(returnDetailsSchema.safeParse({ returnReason: 'OTHER', returnNote: '  ' }).success).toBe(
      false,
    );
    expect(returnDetailsSchema.safeParse({ returnReason: 'DAMAGED' }).success).toBe(true);
  });
});
