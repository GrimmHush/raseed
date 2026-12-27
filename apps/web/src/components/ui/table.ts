/** Shared table classes. TABLE_WRAP scrolls the table inside its card, never the page. */
export const TABLE_WRAP = 'relative overflow-x-auto';
/** text-ink lives here, not on TD, so a cell's own text colour (danger, muted) wins when it inherits. */
export const TABLE = 'w-full text-start text-md text-ink';
/** The header look without padding, for a header whose button carries the padding (SortableTh). */
export const TH_BASE_NO_PAD = 'whitespace-nowrap border-b border-slate-200 text-sm font-normal text-ink-muted';
const TH_BASE = `${TH_BASE_NO_PAD} px-3 py-3`;
export const TH = `${TH_BASE} text-start`;
export const TD = 'border-b border-slate-100 px-3 py-3';
/** Numbers align to the end and use tabular figures. */
export const TD_NUM = `${TD} text-end tabular-nums`;
/** The header over a TD_NUM column. */
export const TH_NUM = `${TH} text-end`;
/** A header that states one direction only (start or end, never both), for a table whose test or style reads the class. */
export const TH_END = `${TH_BASE} text-end`;
/** Added to each header of a table with many columns: the headings wrap, so it fits its card even with wide text spacing (WCAG 1.4.12). */
export const TH_WRAPS = '!whitespace-normal align-bottom';
/** Added to TABLE for a table of about ten columns: narrower gutters from `sm` up, for the same reason. A sortable header pads its button. */
export const TABLE_DENSE = 'sm:[&_td]:!px-2 sm:[&_th:not(:has(button))]:!px-2 sm:[&_th>button]:!px-2';
/** A header that stays at the top of a bounded table box (TableWrap `sticky`). The background hides rows scrolling under it. */
export const THEAD_STICKY = 'sticky top-0 z-10 bg-surface';
/** The bounded vertical scroll box of a long table: a plain class in index.css, from `sm` up. */
export const TABLE_SCROLL_Y = 'table-scroll-y';

/*
 * Tables that stack as cards below `sm` (the item list's M21 pattern). Each stacked table sets explicit ARIA roles
 * (display:block drops table semantics in Safari) and a cell's label is generated content (STACK_LABEL), never a text
 * node, so a cell's text is the same at every width.
 */
export const STACK_TABLE = 'block sm:table';
/**
 * The header row is gone below `sm` (display: none), not visually hidden: a card names its cells itself (STACK_LABEL,
 * a row header, a self-describing value or button), and a visually hidden header would keep every column, including
 * those the card drops (STACK_HIDE), so a screen reader would announce the wrong header, and a sortable header's
 * buttons would take the keyboard focus while invisible (WCAG 2.4.7). The cost: a phone does not sort the plan (ruling 7).
 */
export const STACK_THEAD = 'hidden sm:table-header-group';
/** Sticks from `sm` up only; below `sm` the header is not displayed. */
export const STACK_THEAD_STICKY = `${STACK_THEAD} sm:sticky sm:top-0 sm:z-10 sm:bg-surface`;
export const STACK_TBODY = 'block divide-y divide-slate-200 sm:table-row-group sm:divide-y-0';
/**
 * M36: a card is a two-column grid, so its figures line up with the card above and below. A flex row that wrapped put
 * each figure wherever the one before it ended.
 */
export const STACK_TR = 'grid grid-cols-2 items-start gap-x-4 gap-y-3 p-4 sm:table-row sm:p-0';
/** Three short figures under a name: one row of three. */
export const STACK_TR_THREE = 'grid grid-cols-3 items-start gap-x-4 gap-y-3 p-4 sm:table-row sm:p-0';
/** A cell: padded and ruled from sm up; below sm the row is a padded stack and the cell adds nothing. */
export const STACK_TD = 'min-w-0 sm:border-b sm:border-slate-100 sm:px-3 sm:py-3';
export const STACK_TD_NUM = `${STACK_TD} tabular-nums sm:text-end`;
/** A cell that takes its own line in the card. */
export const STACK_FULL = 'col-span-full';
/** A cell the card leaves out. */
export const STACK_HIDE = 'hidden sm:table-cell';
/**
 * The card's label for a cell (its `data-label`, see cellLabel), on its own line above the value: generated content,
 * gone from `sm` up where the header names the cell. A line of its own also keeps an Arabic label from turning the
 * digits after it round (2026-12-25 read as 25-12-2026).
 */
export const STACK_LABEL = 'before:mb-0.5 before:block before:text-xs before:font-normal before:text-ink-muted before:content-[attr(data-label)] sm:before:content-none';
/** Text buttons in a card or at the start of a line: their words, not their padding, line up with the text above. */
export const ACTIONS_START = '-ms-3.5 -mb-2 flex flex-wrap items-center gap-x-1 sm:m-0';

/**
 * The `data-label` of a stacked table's cell (STACK_LABEL draws it above the value below `sm`). It is an attribute,
 * not a text node, so the cell's own text stays the value alone at every width.
 */
export function cellLabel(label: string): { 'data-label': string } {
  return { 'data-label': label };
}
