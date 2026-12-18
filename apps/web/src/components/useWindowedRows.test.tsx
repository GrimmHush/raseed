import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { UIEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OVERSCAN, usePrinting, useWindowedRows, type WindowedRows } from './useWindowedRows';

// M18 (audit-carry W1, D-176): scroll coalescing, the measured row height, the resync after printing, and print.

/** A scroll event as React hands it to `onScroll`: only `currentTarget` is read. */
const scrollEvent = (scrollTop: number, clientHeight = 480) =>
  ({ currentTarget: { scrollTop, clientHeight } }) as unknown as UIEvent<HTMLDivElement>;

/** A manual animation-frame queue, so a test decides when the frame runs. */
let frames: Map<number, FrameRequestCallback>;
let nextId: number;
const flushFrames = () =>
  act(() => {
    const due = [...frames.values()];
    frames.clear();
    for (const cb of due) cb(0);
  });

beforeEach(() => {
  frames = new Map();
  nextId = 1;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextId++;
    frames.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useWindowedRows', () => {
  it('coalesces a burst of scroll events into one frame, and the last position wins', () => {
    const { result } = renderHook(() => useWindowedRows(5000, 44, true));
    expect(result.current.start).toBe(0);

    act(() => {
      result.current.scroll.onScroll!(scrollEvent(100 * 44));
      result.current.scroll.onScroll!(scrollEvent(500 * 44));
      result.current.scroll.onScroll!(scrollEvent(1000 * 44));
    });
    // One frame scheduled for three events, and nothing re-rendered yet.
    expect(frames.size).toBe(1);
    expect(result.current.start).toBe(0);

    flushFrames();
    expect(result.current.start).toBe(1000 - OVERSCAN);
    expect(result.current.padTop).toBe((1000 - OVERSCAN) * 44);

    // The next event schedules a new frame.
    act(() => result.current.scroll.onScroll!(scrollEvent(2000 * 44)));
    expect(frames.size).toBe(1);
    flushFrames();
    expect(result.current.start).toBe(2000 - OVERSCAN);
  });

  it('cancels a pending frame on unmount', () => {
    const { result, unmount } = renderHook(() => useWindowedRows(5000, 44, true));
    act(() => result.current.scroll.onScroll!(scrollEvent(100 * 44)));
    expect(frames.size).toBe(1);
    unmount();
    expect(frames.size).toBe(0);
  });

  it('uses the first measured row height in place of the estimate, measured once', () => {
    const { result } = renderHook(() => useWindowedRows(5000, 44, true));
    const row = (height: number) => ({ getBoundingClientRect: () => ({ height }) }) as unknown as HTMLElement;

    // Not laid out (0): the estimate stays.
    act(() => result.current.measureRef(row(0)));
    expect(result.current.rowHeight).toBe(44);

    act(() => result.current.measureRef(row(52.5)));
    expect(result.current.rowHeight).toBe(52.5);
    // A later first row (after a scroll) is not measured again.
    act(() => result.current.measureRef(row(80)));
    expect(result.current.rowHeight).toBe(52.5);

    act(() => result.current.scroll.onScroll!(scrollEvent(1000 * 52.5)));
    flushFrames();
    expect(result.current.start).toBe(1000 - OVERSCAN);
    expect(result.current.padTop).toBe((1000 - OVERSCAN) * 52.5);
    expect(result.current.padTop + (result.current.end - result.current.start) * 52.5 + result.current.padBottom).toBe(5000 * 52.5);
  });

  function harness() {
    let win!: WindowedRows;
    function Harness({ on, paused = false }: { on: boolean; paused?: boolean }) {
      win = useWindowedRows(5000, 44, on, paused);
      return <div data-testid="box" ref={win.scroll.scrollRef} onScroll={win.scroll.onScroll} />;
    }
    const view = render(<Harness on />);
    const box = screen.getByTestId('box');
    box.scrollTop = 3000 * 44;
    fireEvent.scroll(box);
    flushFrames();
    return { Harness, view, box, win: () => win };
  }

  it('paused (printing), every row renders; afterwards the box goes back to where the reader was', () => {
    const { Harness, view, box, win } = harness();
    expect(win().start).toBe(3000 - OVERSCAN);

    view.rerender(<Harness on paused />);
    expect(win()).toMatchObject({ start: 0, end: 5000, padTop: 0, padBottom: 0, scroll: {} });

    // Paused, the box has no max height, so its offset falls to 0 with no scroll event (as in a browser).
    box.scrollTop = 0;
    view.rerender(<Harness on />);
    expect(box.scrollTop).toBe(3000 * 44);
    expect(win().start).toBe(3000 - OVERSCAN);
  });

  it('turned off for good, the position is dropped: back on, the window follows the box as it now is', () => {
    const { Harness, view, box, win } = harness();
    view.rerender(<Harness on={false} />);
    box.scrollTop = 0;
    view.rerender(<Harness on />);
    expect(box.scrollTop).toBe(0);
    expect(win().start).toBe(0);
    expect(win().padTop).toBe(0);
  });

  it('turned off while paused, the kept position is dropped too', () => {
    const { Harness, view, box, win } = harness();
    view.rerender(<Harness on paused />);
    view.rerender(<Harness on={false} paused />);
    box.scrollTop = 0;
    view.rerender(<Harness on />);
    expect(box.scrollTop).toBe(0);
    expect(win().start).toBe(0);
  });
});

describe('usePrinting', () => {
  it('is true between beforeprint and afterprint', () => {
    const { result } = renderHook(() => usePrinting());
    expect(result.current).toBe(false);
    // Rendered synchronously (flushSync): true already inside act, before act's own flush.
    let during = false;
    act(() => {
      window.dispatchEvent(new Event('beforeprint'));
      during = result.current;
    });
    expect(during).toBe(true);
    expect(result.current).toBe(true);
    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(result.current).toBe(false);
  });

  it('stays false for a read-only company: its main is left off the printout (D-054)', () => {
    const { result } = renderHook(() => usePrinting());
    document.documentElement.setAttribute('data-readonly', '');
    try {
      act(() => {
        window.dispatchEvent(new Event('beforeprint'));
      });
      expect(result.current).toBe(false);
    } finally {
      document.documentElement.removeAttribute('data-readonly');
    }
  });

  it('unmounting removes both listeners', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    try {
      const { unmount } = renderHook(() => usePrinting());
      const added = (type: string) => add.mock.calls.find(([t]) => t === type)?.[1];
      expect(added('beforeprint')).toBeTypeOf('function');
      expect(added('afterprint')).toBeTypeOf('function');
      unmount();
      expect(remove).toHaveBeenCalledWith('beforeprint', added('beforeprint'));
      expect(remove).toHaveBeenCalledWith('afterprint', added('afterprint'));
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});
