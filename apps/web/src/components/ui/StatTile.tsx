import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from './Badge';

/** The figures of a screen as one panel, split by hairlines (the gap shows the panel's own colour). */
export function StatStrip({ children }: { children: ReactNode }) {
  return <div className="grid gap-px overflow-hidden rounded-card bg-slate-200 shadow-card sm:grid-cols-2 lg:grid-cols-4">{children}</div>;
}

/** One headline figure, inside a StatStrip. The value arrives formatted (formatInt / formatMoney); a tile with `to` is a link.
 * `note` is a short caveat under the value (a warning badge, or `noteTone` danger for an urgent count); `noteTestId`
 * lets a screen name it for tests. */
export function StatTile({ label, value, unit, to, tone = 'default', note, noteTone = 'warning', noteTestId }: {
  label: string;
  value: string;
  /** A trailing unit (the company currency on a money tile), isolated so it keeps its place beside the figure in RTL. */
  unit?: string;
  to?: string;
  tone?: 'default' | 'danger';
  note?: string;
  noteTone?: 'warning' | 'danger';
  noteTestId?: string;
}) {
  const base = 'block bg-white p-5 sm:p-6';
  const body = (
    <>
      <span className="block text-sm text-ink-muted">{label}</span>
      <span className={`mt-2 flex flex-wrap items-baseline text-2xl font-semibold xl:text-3xl tracking-tight tabular-nums rtl:tracking-normal ${tone === 'danger' ? 'text-danger-700' : 'text-ink'}`}>
        {value}
        {unit && <bdi data-testid="stat-unit" className="ms-1.5 text-md font-normal tracking-normal text-ink-muted">{unit}</bdi>}
      </span>
      {note && (
        <span data-testid={noteTestId} className="mt-1 block">
          <Badge tone={noteTone}>{note}</Badge>
        </span>
      )}
    </>
  );
  if (!to) return <div className={base}>{body}</div>;
  return (
    <Link to={to} className={`${base} transition duration-150 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-600`}>
      {body}
    </Link>
  );
}
