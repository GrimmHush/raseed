import { ERROR_CODES, MovementType } from '@raseed/shared';
import type { IssueBody, IssueLinesBody, ReceiptBody, ReceiptLinesBody } from '../api/queries';
import { buildEntry, movementFieldErrors, type EntryErrors, type EntryValues } from './movementBody';

/** The two types several items can be recorded on at once (D-240). */
export type SeveralType = typeof MovementType.RECEIPT | typeof MovementType.ISSUE;

/** What is typed on one line. */
type LineValues = Pick<EntryValues, 'itemId' | 'qty' | 'price' | 'expiryDate' | 'expiryOffered'>;
/** What all the lines share. */
type SharedValues = Omit<EntryValues, keyof LineValues | 'type'> & { type: SeveralType };

/** The fields of a line an error can be shown on; `duplicate` is an item an earlier line has. */
export type LineErrors = Partial<Record<'item' | 'qty' | 'price' | 'expiry' | 'duplicate', true>>;
export interface SeveralErrors {
  shared: EntryErrors;
  /** By the line's index as sent. */
  lines: Record<number, LineErrors>;
}

type BuiltSeveral =
  | { ok: true; body: ReceiptLinesBody | IssueLinesBody }
  | { ok: false; errors: SeveralErrors };

/** An entry's errors, those of its line apart from the shared ones. */
function split({ item, qty, price, expiry, ...shared }: EntryErrors): { line: LineErrors; shared: EntryErrors } {
  return { line: { ...(item ? { item } : {}), ...(qty ? { qty } : {}), ...(price ? { price } : {}), ...(expiry ? { expiry } : {}) }, shared };
}

/**
 * The body of several items. Each line is built and checked as the single entry it is (`buildEntry`, so the shared
 * schemas), then the lines are put under what they have in common. The server repeats every check.
 */
export function buildSeveral(shared: SharedValues, lines: readonly LineValues[], now: Date, timeZone: string): BuiltSeveral {
  const errors: SeveralErrors = { shared: {}, lines: {} };
  const seen = new Set<string>();
  const bodies: (ReceiptBody & IssueBody)[] = [];
  lines.forEach((line, i) => {
    const built = buildEntry({ ...shared, ...line }, now, timeZone);
    const own: LineErrors = {};
    if (built.ok) bodies.push(built.body as ReceiptBody & IssueBody);
    else {
      const parts = split(built.errors);
      Object.assign(own, parts.line);
      Object.assign(errors.shared, parts.shared);
    }
    if (line.itemId && seen.has(line.itemId)) own.duplicate = true;
    seen.add(line.itemId);
    if (Object.keys(own).length > 0) errors.lines[i] = own;
  });
  if (hasSeveralErrors(errors) || bodies.length === 0) return { ok: false, errors };
  const { itemId: _item, qty: _qty, unitPrice: _price, expiryDate: _expiry, ...header } = bodies[0]!;
  return {
    ok: true,
    body: {
      ...header,
      lines: bodies.map(({ itemId, qty, unitPrice, expiryDate }) => ({
        itemId, qty, ...(unitPrice !== undefined ? { unitPrice } : {}), ...(expiryDate !== undefined ? { expiryDate } : {}),
      })),
    },
  };
}

/** The fields a server 422 names (`lines.2.qty`, `occurredAt`) against the line, or the shared field, they belong to. */
export function severalFieldErrors(fields: readonly { path: string; code: string }[]): SeveralErrors {
  const errors: SeveralErrors = { shared: {}, lines: {} };
  for (const { path, code } of fields) {
    const match = /^lines\.(\d+)\.(.+)$/.exec(path);
    if (!match) {
      Object.assign(errors.shared, movementFieldErrors([{ path, code }]));
      continue;
    }
    const line = match[2] === 'itemId' && code === 'custom' ? { duplicate: true as const } : split(movementFieldErrors([{ path: match[2]!, code }])).line;
    if (Object.keys(line).length > 0) errors.lines[Number(match[1])] = { ...errors.lines[Number(match[1])], ...line };
  }
  return errors;
}

/**
 * The line a refusal is about, by its index as sent, or null when it is about the whole entry. The server checks the day
 * with each line, but all of them share it, so that refusal is never one item's.
 */
export function refusedLineOf(code: string, details: unknown): number | null {
  const line = (details as { line?: unknown } | null | undefined)?.line;
  return typeof line === 'number' && code !== ERROR_CODES.BACKDATE_NOT_ALLOWED ? line : null;
}

export const hasSeveralErrors = (e: SeveralErrors) => Object.keys(e.shared).length > 0 || Object.keys(e.lines).length > 0;
