import { describe, expect, it } from 'vitest';
import { ownField } from './own-field';

describe('ownField', () => {
  it('reads only what the object itself holds', () => {
    expect(ownField({ gate: 'A', constructor: 'Ali' } as Record<string, string>, 'constructor')).toBe('Ali');
    expect(ownField({ gate: 'A' }, 'gate')).toBe('A');
    expect(ownField({ gate: 'A' } as Record<string, unknown>, 'constructor')).toBeUndefined();
    expect(ownField({ gate: null }, 'gate')).toBeNull();
  });

  it('has nothing to read without values', () => {
    expect(ownField(null, 'gate')).toBeUndefined();
    expect(ownField(undefined, 'constructor')).toBeUndefined();
  });
});
