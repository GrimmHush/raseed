import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

/**
 * The place of the checked option inside its group, for a thumb that slides there. Read from the layout, because the
 * options have different widths and may wrap. Null until it is measured, and where there is no layout (a test).
 */
export function useSlidingThumb<T extends HTMLElement>(checked: string) {
  const group = useRef<T>(null);
  const [style, setStyle] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    const root = group.current;
    if (!root) return undefined;
    const measure = () => {
      const option = root.querySelector<HTMLElement>('[aria-checked="true"]');
      setStyle(option && option.offsetWidth > 0
        // offsetLeft is a distance from the left edge in both directions, so the thumb is anchored left in Arabic too.
        ? { width: option.offsetWidth, height: option.offsetHeight, transform: `translate(${option.offsetLeft}px, ${option.offsetTop}px)` }
        : null);
    };
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    // The options too: a change of language mirrors them inside a group whose own size stays the same.
    observer.observe(root);
    root.querySelectorAll('[role="radio"]').forEach((option) => observer.observe(option));
    return () => observer.disconnect();
  }, [checked]);
  return { group, style };
}
