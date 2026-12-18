import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { blurUpdate, useChangedFields } from './formValidation';

describe('blurUpdate', () => {
  it('replaces only the blurred field', () => {
    const current = { code: 'Code is taken', name: 'Name is required' };
    expect(blurUpdate<'code' | 'name'>(current, 'name', { name: 'Too long', code: 'ignored' })).toEqual({
      code: 'Code is taken',
      name: 'Too long',
    });
  });

  it('removes the field when fresh has none', () => {
    const current = { code: 'Code is taken', name: 'Name is required' };
    const next = blurUpdate<'code' | 'name'>(current, 'name', {});
    expect(next).toEqual({ code: 'Code is taken' });
    expect('name' in next).toBe(false);
    // The input is not mutated.
    expect(current.name).toBe('Name is required');
  });
});

describe('useChangedFields', () => {
  it('takeChanged is true once per change', () => {
    const { result } = renderHook(() => useChangedFields<'a' | 'b'>());
    expect(result.current.takeChanged('a')).toBe(false);
    result.current.markChanged('a');
    expect(result.current.takeChanged('b')).toBe(false);
    expect(result.current.takeChanged('a')).toBe(true);
    expect(result.current.takeChanged('a')).toBe(false);
  });

  it('clear forgets every change', () => {
    const { result } = renderHook(() => useChangedFields<'a' | 'b'>());
    result.current.markChanged('a');
    result.current.markChanged('b');
    result.current.clear();
    expect(result.current.takeChanged('a')).toBe(false);
    expect(result.current.takeChanged('b')).toBe(false);
  });
});
