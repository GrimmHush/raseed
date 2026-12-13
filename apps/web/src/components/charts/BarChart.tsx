export interface BarChartRow {
  id: string;
  /** Already-localised item name. */
  label: string;
  /** The server's Decimal string; used only to scale the bar. */
  value: string;
  /** The server's figure, formatted for display by the caller (Western digits). */
  display: string;
}

/**
 * Horizontal bar chart in plain SVG, one series, one hue. It is a two-column table (name, figure) with
 * a caption, so a screen reader reads the values as a table; the bars are decoration beside the figure
 * and hidden from assistive tech. Bars start at the inline start: the left in LTR and the right in RTL
 * (`dir`), because an SVG rect does not mirror by itself.
 * The bar length is a display scale (value relative to the largest value in the server's own list),
 * not a business figure; every number shown is the server's, formatted by the caller.
 */
export function BarChart({ rows, dir, caption, headers, emptyText }: {
  rows: BarChartRow[];
  dir: 'ltr' | 'rtl';
  /** The table's name, read out before its rows (visually hidden: the card heading shows it). */
  caption: string;
  /** The two column headers, visually hidden. */
  headers: { item: string; value: string };
  emptyText: string;
}) {
  if (rows.length === 0) return <p className="text-sm text-slate-500">{emptyText}</p>;
  const max = Math.max(...rows.map((r) => Number(r.value)), 0);
  return (
    // relative: keeps the absolutely positioned sr-only caption and headers inside the card.
    <table className="relative w-full table-fixed text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{headers.item}</th>
          <th scope="col">{headers.value}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const pct = max > 0 ? Math.max(0, Math.min(100, (Number(r.value) / max) * 100)) : 0;
          return (
            <tr key={r.id}>
              <th scope="row" className="w-28 truncate py-1 pe-3 text-start font-normal text-slate-800 sm:w-40" title={r.label}>
                <bdi>{r.label}</bdi>
              </th>
              <td className="py-1">
                <span className="flex items-center gap-3">
                  <svg aria-hidden="true" width="100%" height="12" className="block min-w-0 flex-1">
                    <rect data-testid="bar" x={dir === 'rtl' ? `${100 - pct}%` : '0%'} y="0" width={`${pct}%`} height="12" rx="4" className="fill-brand-700" />
                  </svg>
                  <span className="shrink-0 tabular-nums text-slate-700">{r.display}</span>
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
