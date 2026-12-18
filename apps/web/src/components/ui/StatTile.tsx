import { Link } from 'react-router-dom';
import { Badge } from './Badge';

/** One headline figure. The value arrives formatted (formatInt / formatMoney); a tile with `to` is a link.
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
  const base = 'block rounded-card border border-slate-200 bg-white p-4 shadow-card';
  const body = (
    <>
      <span className="block text-md text-ink-muted">{label}</span>
      <span className={`mt-1 block text-2xl font-bold tabular-nums ${tone === 'danger' ? 'text-danger-700' : 'text-ink'}`}>
        {value}
        {unit && <bdi data-testid="stat-unit" className="ms-1 text-sm font-semibold text-ink-muted">{unit}</bdi>}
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
    <Link to={to} className={`${base} transition hover:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600`}>
      {body}
    </Link>
  );
}
