import type { ReactNode } from 'react';

/** The three page widths: a data screen (tables), a reading screen (cards and prose), a form. */
export type PageWidth = 'data' | 'reading' | 'form';

const WIDTH: Record<PageWidth, string> = {
  data: 'max-w-7xl',
  reading: 'max-w-5xl',
  form: 'max-w-xl',
};

/**
 * The one `<main id="main">` of a screen. AppShell's skip link targets the id (and makes it focusable from script),
 * so every screen renders its content inside a Page. `busy` sets aria-busy while the screen loads; `className` adds
 * to the shared width and spacing, it does not replace it.
 */
export function Page({ width, children, className, busy }: {
  width: PageWidth;
  children: ReactNode;
  className?: string;
  busy?: boolean;
}) {
  return (
    <main
      id="main"
      aria-busy={busy || undefined}
      className={`mx-auto w-full ${WIDTH[width]} space-y-6 p-4 sm:p-6 lg:p-8${className ? ` ${className}` : ''}`}
    >
      {children}
    </main>
  );
}
