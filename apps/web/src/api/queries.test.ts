import { describe, expect, it, vi } from 'vitest';
import { createApi, qs, type Fetcher } from './queries';

describe('qs', () => {
  it('builds a query string from the values that are set', () => {
    expect(qs({ q: 'cement', limit: 50 })).toBe('?q=cement&limit=50');
  });

  it('is empty, not "?", when nothing is set', () => {
    expect(qs({ q: undefined, cursor: null, categoryId: '' })).toBe('');
  });

  it('leaves out null, undefined and blank but keeps false and 0', () => {
    expect(qs({ a: null, b: undefined, c: '', active: false, offset: 0 })).toBe('?active=false&offset=0');
  });

  it('encodes values, so Arabic search text and reserved characters survive', () => {
    const query = qs({ q: 'أسمنت & رمل=1' });
    expect(new URLSearchParams(query).get('q')).toBe('أسمنت & رمل=1');
    expect(query).not.toContain('&رمل');
  });
});

describe('entry POSTs carry the submitting user (Ruling F-2)', () => {
  it('the six movement creates and transfer receive pass `expectUserId` through to the fetcher', async () => {
    const fetcher = vi.fn().mockResolvedValue({}) as unknown as Fetcher & ReturnType<typeof vi.fn>;
    const api = createApi(fetcher);
    const as = { expectUserId: 'u1' };
    const body = { projectId: 'p', itemId: 'i', qty: '1', occurredAt: '2026-12-04T08:00:00.000Z' };
    await api.createReceipt(body, as);
    await api.createIssue(body, as);
    await api.createOpeningBalance({ ...body, unitCost: '1' }, as);
    await api.createReturnFromSite({ ...body, returnReason: 'EXCESS' }, as);
    await api.createReturnToSupplier({ ...body, returnReason: 'DAMAGED' }, as);
    await api.createAdjustment({ ...body, direction: 'IN', reason: 'count' }, as);
    await api.receiveTransfer('t', { occurredAt: body.occurredAt, lines: [] }, as);
    const calls = (fetcher as unknown as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(7);
    for (const [, init, options] of calls) {
      expect((init as RequestInit).method).toBe('POST');
      expect(options).toEqual(as);
    }
  });
});
