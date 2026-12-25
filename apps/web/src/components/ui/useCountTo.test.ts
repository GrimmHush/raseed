import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCountTo } from './useCountTo';

const motion = (reduced: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced, media: query }));
/** Every figure shown while the target goes from 75 to 750 and back. */
function counting() {
  const seen: number[] = [];
  const hook = renderHook(({ to }) => { const shown = useCountTo(to); seen.push(shown); return shown; }, { initialProps: { to: 75 } });
  return { ...hook, seen };
}

describe('useCountTo', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('counts up to the new figure and down again, ending on it exactly', async () => {
    motion(false);
    const { result, rerender, seen } = counting();
    rerender({ to: 750 });
    await waitFor(() => expect(result.current).toBe(750));
    expect(seen.some((n) => n > 75 && n < 750)).toBe(true);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    rerender({ to: 75 });
    await waitFor(() => expect(result.current).toBe(75));
  });

  it('goes straight there when the device asks for less motion', () => {
    motion(true);
    const { result, rerender, seen } = counting();
    rerender({ to: 750 });
    expect(result.current).toBe(750);
    expect(new Set(seen)).toEqual(new Set([75, 750]));
  });
});
