export interface BarChartRow {
  id: string;
  /** Already-localised item name. */
  label: string;
  /** The server's Decimal string; used only to scale the bar. */
  value: string;
  /** The server's figure, formatted for display by the caller (Western digits). */
  display: string;
  /** Spoken label for the bar, e.g. "Cement: 120 bag". */
  ariaLabel: string;
}

/**
 * Horizontal bar chart in plain SVG, one series, one hue. Bars start at the inline start: the left in
 * LTR and the right in RTL (`dir`), because an SVG rect does not mirror by itself.
 * The bar length is a display scale (value relative to the largest value in the server's own list),
 * not a business figure; every number shown is the server's, formatted by the caller.
 */
export function BarChart({ rows, dir, emptyText }: { rows: BarChartRow[]; dir: 'ltr' | 'rtl'; emptyText: string }) {
  if (rows.length === 0) return <p className="text-sm text-slate-500">{emptyText}</p>;
  const max = Math.max(...rows.map((r) => Number(r.value)), 0);
  return (
    <ul className="space-y-2">
      {rows.map((r) => {
        const pct = max > 0 ? Math.max(0, Math.min(100, (Number(r.value) / max) * 100)) : 0;
        return (
          <li key={r.id} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm">
            <span className="truncate text-slate-800" title={r.label}><bdi>{r.label}</bdi></span>
            <svg role="img" aria-label={r.ariaLabel} width="100%" height="12" className="block">
              <rect data-testid="bar" x={dir === 'rtl' ? `${100 - pct}%` : '0%'} y="0" width={`${pct}%`} height="12" rx="4" fill="#2563eb" />
            </svg>
            <span className="tabular-nums text-slate-700">{r.display}</span>
          </li>
        );
      })}
    </ul>
  );
}
