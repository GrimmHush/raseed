/** Shared table classes. TABLE_WRAP scrolls the table inside its card, never the page. */
export const TABLE_WRAP = 'relative overflow-x-auto';
/** text-ink lives here, not on TD, so a cell's own text colour (danger, muted) wins when it inherits. */
export const TABLE = 'w-full text-start text-md text-ink';
const TH_BASE = 'whitespace-nowrap border-b border-slate-200 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-muted rtl:normal-case rtl:tracking-normal';
export const TH = `${TH_BASE} text-start`;
export const TD = 'border-b border-slate-100 px-3 py-2';
/** Numbers align to the end and use tabular figures. */
export const TD_NUM = `${TD} text-end tabular-nums`;
/** The header over a TD_NUM column. */
export const TH_NUM = `${TH} text-end`;
/** A header that states one direction only (start or end, never both), for a table whose test or style reads the class. */
export const TH_END = `${TH_BASE} text-end`;
