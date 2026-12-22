import { useEffect, useRef, type ReactNode } from 'react';

/** Takes the focus when it appears, so a result or a question shown away from the pressed button is seen and read. */
export function FocusOnShow({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return <div ref={ref} tabIndex={-1} className="scroll-mt-20 rounded-card outline-none">{children}</div>;
}
