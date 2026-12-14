/**
 * The bounded alert of one job run (M15, C7, D-122, D-124): what a company's findings become. Shared by the ledger and
 * Paystack reconciliations so both keep the same caps (controller ruling, Task 6 fix round 1): at most LOG_LINE_CAP log
 * lines plus one line counting the rest, and ONE Sentry event per company per run with counts and the first
 * EVENT_ITEM_CAP items, ids only (never a name or an amount). A systemic cause costs one event per company, not one per
 * finding; `findings` in the job's answer stays exact.
 */

/** Finding log lines per company per run; past it one line says how many more there were. */
export const LOG_LINE_CAP = 200;
/** Items (ledgers, references) the one Sentry event names. */
export const EVENT_ITEM_CAP = 10;

export interface FindingSummaryShape<F> {
  /** The log line of one finding. */
  line(finding: F): string;
  /** The line counting what was not logged. */
  more(notLogged: number, total: number): string;
  /** What the event counts the finding under (`field:n,...`). */
  countBy(finding: F): string;
  /** The item the event names (deduplicated, in order). */
  item(finding: F): string;
  /** The event's message from its counts: `counts` is `key:n,...`, `first` the named items. */
  event(summary: { findings: number; items: number; counts: string; first: string }): string;
}

/** Pure: the capped log lines and the one event message (null when there is nothing to report). */
export function summarizeFindings<F>(findings: readonly F[], shape: FindingSummaryShape<F>): { lines: string[]; event: string | null } {
  if (findings.length === 0) return { lines: [], event: null };
  const lines = findings.slice(0, LOG_LINE_CAP).map((f) => shape.line(f));
  if (findings.length > LOG_LINE_CAP) lines.push(shape.more(findings.length - LOG_LINE_CAP, findings.length));
  const counts = new Map<string, number>();
  for (const f of findings) counts.set(shape.countBy(f), (counts.get(shape.countBy(f)) ?? 0) + 1);
  const items = [...new Set(findings.map((f) => shape.item(f)))];
  const first = items.slice(0, EVENT_ITEM_CAP).join(',') + (items.length > EVENT_ITEM_CAP ? ` (+${items.length - EVENT_ITEM_CAP} more)` : '');
  return {
    lines,
    event: shape.event({ findings: findings.length, items: items.length, counts: [...counts].map(([key, n]) => `${key}:${n}`).join(','), first }),
  };
}
