import {
  createIssueSchema,
  createOpeningBalanceSchema,
  createReceiptSchema,
  dec,
  MovementType,
} from '@raseed/shared';
import type { IssueBody, OpeningBalanceBody, ReceiptBody } from '../api/queries';

/** The three types M1 exposes over HTTP. */
export type EntryType = typeof MovementType.RECEIPT | typeof MovementType.ISSUE | typeof MovementType.OPENING_BALANCE;

/** Where an entry error can be shown. Each is a key under `movements:entry.errors`. */
export type EntryField = 'item' | 'project' | 'qty' | 'price' | 'date' | 'future';
export type EntryErrors = Partial<Record<EntryField, true>>;

export interface EntryValues {
  type: EntryType;
  projectId: string;
  itemId: string;
  qty: string;
  /** A calendar day, YYYY-MM-DD, as a date input holds it. */
  date: string;
  price: string;
  /** Whether the price field was on offer; when it was not, nothing is sent however the state looks. */
  priceOffered: boolean;
}

export type BuiltEntry =
  | { ok: true; type: EntryType; body: ReceiptBody | IssueBody | OpeningBalanceBody }
  | { ok: false; errors: EntryErrors };

/** Today as the user's calendar knows it (a date input's value). */
export function localDay(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Arabic-Indic (U+0660-0669) and Eastern Arabic-Indic (U+06F0-06F9) digits to Western, and the Arabic decimal
 * separator (U+066B) to a point. An Arabic phone keyboard types these; section 12's Western-digits rule is about what
 * is displayed, and rejecting what a storekeeper typed would leave them unable to enter a quantity.
 */
export function westernDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066B/g, '.');
}

/**
 * The earliest day a user without back-dating rights may pick: the API counts whole UTC days, and a day exactly
 * `limitDays` back is allowed. A courtesy bound for the date input; the server's refusal is the guarantee.
 */
export function earliestAllowedDay(now: Date, limitDays: number): string {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - limitDays));
  return day.toISOString().slice(0, 10);
}

/**
 * The instant to send for a calendar day. Today is the moment of entry, so a movement entered at
 * 08:00 is not stamped midday. Any other day is noon UTC, which is that same day in every timezone
 * the product is sold in and counts as exactly N whole UTC days back for the back-dating limit.
 */
export function instantFor(date: string, now: Date): string {
  return date === localDay(now) ? now.toISOString() : `${date}T12:00:00.000Z`;
}

/** Zod issue paths and the paths of a server 422 are the same thing; both end up against these fields. */
export function movementFieldErrors(fields: { path: string; code: string }[]): EntryErrors {
  const out: EntryErrors = {};
  for (const { path, code } of fields) {
    const head = path.split('.')[0];
    if (head === 'qty') out.qty = true;
    else if (head === 'unitPrice' || head === 'unitCost') out.price = true;
    else if (head === 'projectId') out.project = true;
    else if (head === 'itemId') out.item = true;
    else if (head === 'occurredAt') out[code === 'custom' ? 'future' : 'date'] = true;
  }
  return out;
}

/**
 * Checks the entry against the shared schemas the API uses (so the two cannot drift) and builds the
 * request body. The server repeats every check: this only saves a round trip and points at the field.
 * A future day needs no check of its own: the schema refuses the instant it becomes, and that issue maps to `future`.
 */
export function buildEntry(values: EntryValues, now: Date): BuiltEntry {
  if (!values.date) return { ok: false, errors: { date: true } };

  const price = values.price.trim();
  const base = { projectId: values.projectId, itemId: values.itemId, qty: values.qty.trim(), occurredAt: instantFor(values.date, now) };
  let body: ReceiptBody | IssueBody | OpeningBalanceBody;
  let parsed;
  if (values.type === MovementType.OPENING_BALANCE) {
    body = { ...base, unitCost: price };
    parsed = createOpeningBalanceSchema.safeParse(body);
  } else if (values.type === MovementType.RECEIPT) {
    // Blank means "price pending", which is its own state on the server, so the field is left out rather than sent empty.
    body = values.priceOffered && price ? { ...base, unitPrice: price } : base;
    parsed = createReceiptSchema.safeParse(body);
  } else {
    body = base;
    parsed = createIssueSchema.safeParse(body);
  }
  if (!parsed.success) {
    return { ok: false, errors: movementFieldErrors(parsed.error.issues.map((i) => ({ path: String(i.path[0] ?? ''), code: i.code }))) };
  }
  return { ok: true, type: values.type, body };
}

/**
 * Whether an issue of `qty` is larger than the cached `available`. An early warning only
 * (section 11): the server's own check is the one that refuses (section 7.2).
 */
export function exceedsAvailable(qty: string, available: string): boolean {
  if (!/^\d+(\.\d+)?$/.test(qty.trim())) return false;
  return dec(qty.trim()).greaterThan(dec(available));
}
