import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge } from './Badge';

/** The figures of a screen as one panel, split by hairlines (the gap shows the panel's own colour). */
export function StatStrip({ children }: { children: ReactNode }) {
  return <div data-tour="figures" className="grid gap-px overflow-hidden rounded-card bg-slate-200 shadow-card md:grid-cols-3">{children}</div>;
}

/** One headline figure, inside a StatStrip. The value arrives formatted (formatInt / formatMoney); a tile with `to` is a link.
 * `note` is a short caveat under the value (a warning badge, or `noteTone` danger for an urgent count); `noteTestId`
 * lets a screen name it for tests. */
export function StatTile({ label, value, unit, to, tone = 'default', hint, note, noteTone = 'warning', noteTestId }: {
  label: string;
  value: string;
  /** A trailing unit (the company currency on a money tile), isolated so it keeps its place beside the figure in RTL. */
  unit?: string;
  to?: string;
  tone?: 'default' | 'danger';
  /** What the figure is about, in a few plain words under it. */
  hint?: string;
  note?: string;
  noteTone?: 'warning' | 'danger';
  noteTestId?: string;
}) {
  const base = 'block bg-white p-5 sm:p-6';
  const body = (
    <>
      <span className="flex items-center justify-between gap-2 text-sm font-semibold text-ink-muted">
        {label}
        {/* The figure opens the list behind it: said by an arrow that leans the way it goes. */}
        {to && <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:scale-125 rtl:-scale-x-100 rtl:group-hover:-scale-x-125" />}
      </span>
      <span className={`mt-2 flex flex-wrap items-baseline text-2xl font-semibold xl:text-3xl tracking-tight tabular-nums rtl:tracking-normal ${tone === 'danger' ? 'text-danger-700' : 'text-ink'}`}>
        {value}
        {unit && <bdi data-testid="stat-unit" className="ms-1.5 text-md font-normal tracking-normal text-ink-muted">{unit}</bdi>}
      </span>
      {(hint || note) && (
        <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
          {hint}
          {note && <span data-testid={noteTestId}><Badge tone={noteTone}>{note}</Badge></span>}
        </span>
      )}
    </>
  );
  if (!to) return <div className={base}>{body}</div>;
  return (
    <Link to={to} className={`${base} group transition duration-150 hover:bg-slate-50 active:bg-slate-100 -outline-offset-2`}>
      {body}
    </Link>
  );
}
