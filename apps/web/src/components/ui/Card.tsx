import { useId, type ReactNode } from 'react';

/** A white panel. With a `title` it is a labelled region with an h2 (and optional header actions). */
export function Card({ title, actions, children, className = '' }: {
  title?: string;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const headingId = useId();
  const shell = `rounded-card border border-slate-200 bg-white p-4 shadow-card ${className}`;
  if (!title) return <div className={shell}>{children}</div>;
  return (
    <section aria-labelledby={headingId} className={shell}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold text-ink">{title}</h2>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
