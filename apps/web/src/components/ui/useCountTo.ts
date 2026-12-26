import { useEffect, useRef, useState } from 'react';

const COUNT_MS = 550;

function still(): boolean {
  return typeof window.matchMedia !== 'function' || typeof requestAnimationFrame !== 'function'
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** `target`, reached by counting from the number shown before it; at once when the device asks for less motion. */
export function useCountTo(target: number): number {
  const [shown, setShown] = useState(target);
  // Where a new count starts: also from the middle of one, when the choice changes again before it ends.
  const current = useRef(target);
  useEffect(() => {
    const from = current.current;
    const show = (value: number) => {
      current.current = value;
      setShown(value);
    };
    if (from === target) return undefined;
    if (still()) {
      show(target);
      return undefined;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const part = Math.min(Math.max((now - start) / COUNT_MS, 0), 1);
      // Fast, then settling on the figure.
      show(part === 1 ? target : Math.round(from + (target - from) * (1 - (1 - part) ** 3)));
      if (part < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}
