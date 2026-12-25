import { act, renderHook } from '@testing-library/react';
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
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('counts up to the new figure and down again, ending on it exactly', () => {
    motion(false);
    // Frames by hand, 100 ms apart: how fast the machine is must not decide the test.
    let clock = 0;
    let next: FrameRequestCallback | null = null;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { next = frame; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { next = null; });
    const run = () => {
      while (next) {
        const frame = next;
        next = null;
        clock += 100;
        act(() => frame(clock));
      }
    };
    const { result, rerender, seen } = counting();
    rerender({ to: 750 });
    run();
    expect(result.current).toBe(750);
    expect(new Set(seen).size).toBeGreaterThan(4);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    rerender({ to: 75 });
    run();
    expect(result.current).toBe(75);
  });

  it('goes straight there when the device asks for less motion', () => {
    motion(true);
    const { result, rerender, seen } = counting();
    rerender({ to: 750 });
    expect(result.current).toBe(750);
    expect(new Set(seen)).toEqual(new Set([75, 750]));
  });
});
