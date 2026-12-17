import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject, type UIEvent } from 'react';
import { flushSync } from 'react-dom';

/** Above this many rows a report table renders only the rows near the viewport (M17-o). */
export const WINDOW_THRESHOLD = 200;
/** Rows drawn above and below the viewport, so a fast scroll never shows a gap. */
export const OVERSCAN = 10;
/** The scroll box's height when the browser cannot measure it yet (and in jsdom). */
const FALLBACK_VIEWPORT = 480;

export interface WindowedRows {
  /** Rows `[start, end)` are rendered. With `enabled` false that is every row. */
  start: number;
  end: number;
  /** Height of the rows left out above and below, for the two spacer rows. */
  padTop: number;
  padBottom: number;
  /** The row height the arithmetic uses: the first rendered row's measured height, else the caller's estimate. */
  rowHeight: number;
  /** Put on the first rendered data row (never a spacer): its height is measured once (M18, D-176). */
  measureRef: (row: HTMLElement | null) => void;
  /** Spread on the scroll box (`TableWrap`); empty when windowing is off. */
  scroll: { scrollRef?: RefObject<HTMLDivElement>; onScroll?: (event: UIEvent<HTMLDivElement>) => void; maxHeight?: number };
}

/**
 * Fixed-row-height windowing with our own code, no dependency (M17-o). Every rendered row must be the same height
 * (the caller pins a minimum and keeps cells on one line), so the first visible row is `scrollTop / rowHeight` and
 * the rows left out are replaced by two spacer rows of the right total height: the scrollbar, the table's width and
 * its totals row behave as if every row were there.
 *
 * M18 (audit-carry W1, D-176):
 * - `rowHeight` is an estimate. The first data row the caller hands to `measureRef` is measured once, so a larger
 *   root font size or a taller line box (which grows every row alike) does not drift the arithmetic.
 * - Scroll events are coalesced to one state update per animation frame, with the last position winning.
 * - When `enabled` turns back on (after printing), the window follows the box's scroll position again.
 */
export function useWindowedRows(count: number, rowHeight: number, enabled: boolean): WindowedRows {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [viewport, setViewport] = useState(FALLBACK_VIEWPORT);
  const [measured, setMeasured] = useState<number | null>(null);
  const measuredRef = useRef<number | null>(null);
  const frame = useRef<number | null>(null);
  const latest = useRef({ top: 0, viewport: 0 });

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    // Read the box now: React clears `currentTarget` once the handler returns.
    const box = event.currentTarget;
    latest.current = { top: box.scrollTop, viewport: box.clientHeight };
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      setTop(latest.current.top);
      if (latest.current.viewport > 0) setViewport(latest.current.viewport);
    });
  }, []);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  // While windowing is off the box has no max height, so its scroll offset falls to 0 with no scroll event. Back on,
  // the window is put where the box now is; otherwise it would show a blank spacer.
  useLayoutEffect(() => {
    if (enabled && ref.current) setTop(ref.current.scrollTop);
  }, [enabled]);

  const measureRef = useCallback((row: HTMLElement | null) => {
    if (!row || measuredRef.current !== null) return;
    const height = row.getBoundingClientRect().height;
    // 0 means not laid out (or jsdom): keep the estimate and measure the next row handed in.
    if (height > 0) {
      measuredRef.current = height;
      setMeasured(height);
    }
  }, []);

  const height = measured ?? rowHeight;
  if (!enabled) return { start: 0, end: count, padTop: 0, padBottom: 0, rowHeight: height, measureRef, scroll: {} };
  const first = Math.min(Math.floor(top / height), Math.max(count - 1, 0));
  const start = Math.max(0, first - OVERSCAN);
  const end = Math.min(count, first + Math.ceil(viewport / height) + OVERSCAN);
  return {
    start,
    end,
    padTop: start * height,
    padBottom: (count - end) * height,
    rowHeight: height,
    measureRef,
    scroll: { scrollRef: ref, onScroll, maxHeight: FALLBACK_VIEWPORT },
  };
}

/**
 * True while the browser prints (M18, D-176). A windowed table turns windowing off then, so the printout has every
 * row, not just the ones near the viewport. `beforeprint` renders synchronously (`flushSync`): the browser lays the
 * page out for print as soon as the listeners return, before a normally scheduled render would run.
 */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}
