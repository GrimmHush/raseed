import { describe, expect, it } from 'vitest';
import { qs } from './queries';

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
