import { Link } from 'react-router-dom';

/** One headline figure. The value arrives formatted (formatInt / formatMoney); a tile with `to` is a link. */
export function StatTile({ label, value, to, tone = 'default' }: {
  label: string;
  value: string;
  to?: string;
  tone?: 'default' | 'danger';
}) {
  const base = 'block rounded-card border border-slate-200 bg-white p-4 shadow-card';
  const body = (
    <>
      <span className="block text-sm text-ink-muted">{label}</span>
      <span className={`mt-1 block text-2xl font-bold tabular-nums ${tone === 'danger' ? 'text-danger-700' : 'text-ink'}`}>{value}</span>
    </>
  );
  if (!to) return <div className={base}>{body}</div>;
  return (
    <Link to={to} className={`${base} transition hover:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600`}>
      {body}
    </Link>
  );
}
