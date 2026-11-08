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
