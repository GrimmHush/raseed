import { useCallback, useRef, useState, type RefObject, type UIEvent } from 'react';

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
  /** Spread on the scroll box (`TableWrap`); empty when windowing is off. */
  scroll: { scrollRef?: RefObject<HTMLDivElement>; onScroll?: (event: UIEvent<HTMLDivElement>) => void; maxHeight?: number };
}

/**
 * Fixed-row-height windowing with our own code, no dependency (M17-o). Every rendered row must be
 * exactly `rowHeight` tall (the caller pins it), so the first visible row is `scrollTop / rowHeight`
 * and the rows left out are replaced by two spacer rows of the right total height: the scrollbar,
 * the table's width and its totals row behave as if every row were there.
 */
export function useWindowedRows(count: number, rowHeight: number, enabled: boolean): WindowedRows {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [viewport, setViewport] = useState(FALLBACK_VIEWPORT);
  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const box = event.currentTarget;
    setTop(box.scrollTop);
    if (box.clientHeight > 0) setViewport(box.clientHeight);
  }, []);
  if (!enabled) return { start: 0, end: count, padTop: 0, padBottom: 0, scroll: {} };
  const first = Math.min(Math.floor(top / rowHeight), Math.max(count - 1, 0));
  const start = Math.max(0, first - OVERSCAN);
  const end = Math.min(count, first + Math.ceil(viewport / rowHeight) + OVERSCAN);
  return {
    start,
    end,
    padTop: start * rowHeight,
    padBottom: (count - end) * rowHeight,
    scroll: { scrollRef: ref, onScroll, maxHeight: FALLBACK_VIEWPORT },
  };
}
