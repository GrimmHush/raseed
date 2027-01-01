import { createIssueLinesSchema, createReceiptLinesSchema } from '@raseed/shared';
import { describe, expect, it } from 'vitest';
import { buildSeveral, refusedLineOf, severalFieldErrors } from './severalBody';

const P = '11111111-1111-4111-8111-111111111111';
const A = '33333333-3333-4333-8333-333333333333';
const B = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-20T09:00:00.000Z');
const ZONE = 'Africa/Nairobi';
const shared = { type: 'RECEIPT' as const, projectId: P, date: '2026-12-20', priceOffered: true };
const line = (itemId: string, qty: string, over: object = {}) => ({ itemId, qty, price: '', expiryDate: '', expiryOffered: false, ...over });

describe('buildSeveral', () => {
  it('puts what is shared once, and the price and expiry on their own lines only', () => {
    const built = buildSeveral({ ...shared, supplier: ' Bamburi ', docNo: 'DN-1' }, [
      line(A, '٥', { price: '10', expiryDate: '2027-01-01', expiryOffered: true }),
      line(B, '2', { expiryDate: '2027-01-01' }),
    ], NOW, ZONE);
    expect(built).toEqual({
      ok: true,
      body: {
        projectId: P, occurredAt: NOW.toISOString(), supplier: 'Bamburi', docNo: 'DN-1',
        // The first line's price never spreads to one left without: that one waits for its price.
        lines: [{ itemId: A, qty: '5', unitPrice: '10', expiryDate: '2027-01-01' }, { itemId: B, qty: '2' }],
      },
    });
    expect(built.ok && createReceiptLinesSchema.safeParse(built.body).success).toBe(true);
  });

  it('an issue carries its place and no price', () => {
    const built = buildSeveral({ ...shared, type: 'ISSUE', tags: { block: ' A ', floor: '' }, customFields: { gate: 'N' } }, [line(A, '1', { price: '9' })], NOW, ZONE);
    expect(built).toEqual({ ok: true, body: { projectId: P, occurredAt: NOW.toISOString(), block: 'A', customFields: { gate: 'N' }, lines: [{ itemId: A, qty: '1' }] } });
    expect(built.ok && createIssueLinesSchema.safeParse(built.body).success).toBe(true);
  });

  it('names each line\'s own problems, the shared ones once, and the second of an item', () => {
    const built = buildSeveral({ ...shared, projectId: '' }, [line(A, '1'), line('', '0', { price: 'x' }), line(A, '2')], NOW, ZONE);
    expect(built).toEqual({ ok: false, errors: { shared: { project: true }, lines: { 1: { item: true, qty: true, price: true }, 2: { duplicate: true } } } });
  });

  it('a retried entry keeps its instant while its day is unchanged', () => {
    const at = '2026-12-18T07:30:00.000Z';
    const built = buildSeveral({ ...shared, date: '2026-12-18', originalOccurredAt: at }, [line(A, '1')], NOW, ZONE);
    expect(built.ok && built.body.occurredAt).toBe(at);
  });
});

describe('what the server names', () => {
  it('field paths go to their line, or to what is shared', () => {
    expect(severalFieldErrors([
      { path: 'lines.2.qty', code: 'custom' }, { path: 'lines.2.unitPrice', code: 'custom' }, { path: 'lines.0.itemId', code: 'custom' },
      { path: 'lines.1.itemId', code: 'invalid_format' }, { path: 'occurredAt', code: 'custom' }, { path: 'lines', code: 'too_big' },
    ])).toEqual({ shared: { future: true }, lines: { 0: { duplicate: true }, 1: { item: true }, 2: { qty: true, price: true } } });
  });

  it('a refusal is a line\'s, except that of the day, which all lines share', () => {
    expect(refusedLineOf('INSUFFICIENT_STOCK', { line: 2, available: '1' })).toBe(2);
    expect(refusedLineOf('BACKDATE_NOT_ALLOWED', { line: 0 })).toBeNull();
    expect(refusedLineOf('PRICE_NOT_ALLOWED', undefined)).toBeNull();
  });
});
