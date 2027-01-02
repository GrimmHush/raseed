import { addDays, dayInZone, dec, movementInputByType, MovementType, reasonText, zonedDayBounds } from '@raseed/shared';
import type { EntryBody } from '../api/queries';
import { westernDigits } from './westernDigits';

/** The types the entry screen records (a transfer has its own screen). */
export type EntryType =
  | typeof MovementType.RECEIPT
  | typeof MovementType.ISSUE
  | typeof MovementType.OPENING_BALANCE
  | typeof MovementType.RETURN_FROM_SITE
  | typeof MovementType.RETURN_TO_SUPPLIER
  | typeof MovementType.ADJUSTMENT;

/** Where an entry error can be shown. Each is a key under `movements:entry.errors`. */
export type EntryField =
  | 'item' | 'project' | 'qty' | 'price' | 'date' | 'future' | 'beforeIssue'
  | 'expiry' | 'returnReason' | 'returnNote' | 'direction' | 'reason' | 'changeReason';
export type EntryErrors = Partial<Record<EntryField, true>>;

export interface EntryValues {
  type: EntryType;
  projectId: string;
  itemId: string;
  qty: string;
  /** A calendar day, YYYY-MM-DD, as a date input holds it. */
  date: string;
  price: string;
  /** Whether the price field was on offer; when it was not, nothing is sent however the state looks, but `keptPrice`. */
  priceOffered: boolean;
  /**
   * A correction or edit request of a receipt only: the price stored on the corrected receipt, re-sent unchanged when the
   * price field is hidden (a STOREKEEPER where the project forbids it, O3 / D-106), so fixing a quantity keeps the price.
   */
  keptPrice?: string | null;
  /** A receipt of an item that tracks expiry only: a day, YYYY-MM-DD, or blank for none. Ignored when `expiryOffered` is false. */
  expiryDate?: string;
  expiryOffered?: boolean;
  /** A receipt and a return to supplier only: who, and the number on their delivery note. Left out of the body when blank. */
  supplier?: string;
  docNo?: string;
  returnReason?: string;
  returnNote?: string;
  /** An issue only. Each is trimmed and left out of the body when blank: the server treats "" as a real tag value. */
  tags?: Partial<Record<'block' | 'floor' | 'apartment' | 'element' | 'supervisor', string>>;
  /** Receipt and issue only: the custom field values as the API takes them (D-035), already normalised by customFieldsBody. */
  customFields?: Record<string, string | null>;
  /** A return from site only; blank means "not from a specific issue". */
  sourceMovementId?: string;
  /** When that issue was recorded, where the screen knows it: nothing comes back before it went out. */
  sourceOccurredAt?: string;
  /** An adjustment only; blank until chosen, which is refused. */
  direction?: '' | 'IN' | 'OUT';
  /** An adjustment's own reason. */
  reason?: string;
  /** The reason for a correction or an edit request. Undefined when the screen is not in one of those modes. */
  changeReason?: string;
  /**
   * A correction or edit request only: the corrected movement's exact instant. While `date` still shows that instant's
   * local day it is sent verbatim, so fixing a price does not move the movement in the ledger; a changed date converts.
   */
  originalOccurredAt?: string;
}

export type BuiltEntry =
  | { ok: true; type: EntryType; body: EntryBody; changeReason?: string }
  | { ok: false; errors: EntryErrors };

/** The movement a correction or edit request starts from. Passed as router state by whoever links to those screens (the API has no single-movement read). */
export interface MovementPrefill {
  id: string;
  type: string;
  projectId: string;
  itemId: string;
  qty: string;
  unitPrice?: string | null;
  unitCost?: string | null;
  direction?: 'IN' | 'OUT';
  occurredAt: string;
  /** The receipt's expiry day, carried so a correction that leaves the field alone keeps it. */
  expiryDate?: string | null;
  /** Carried so that a correction keeps them. */
  supplier?: string | null;
  docNo?: string | null;
  /** An issue's tags, carried so a correction starts from them. */
  block?: string | null;
  floor?: string | null;
  apartment?: string | null;
  element?: string | null;
  supervisor?: string | null;
  /** The movement's custom field values, so a correction starts from them (D-035). */
  customFields?: Record<string, string | null> | null;
}

/** Whether `text` is an acceptable reason for a void, correction or adjustment: the shared rule, not a copy of it. */
export function isValidReason(text: string): boolean {
  return reasonText.safeParse(text).success;
}

/**
 * The earliest day a user without back-dating rights may pick: the API counts whole days in the company's timezone
 * (D-024), and a day exactly `limitDays` back is allowed. A courtesy bound for the date input; the server's refusal is
 * the guarantee.
 */
export function earliestAllowedDay(now: Date, limitDays: number, timeZone: string): string {
  return addDays(dayInZone(now, timeZone), -limitDays);
}

/**
 * B6: whether a queued entry dated `occurredAt` is within one company day of the back-date boundary, so a
 * sync a day or more later may be refused with BACKDATE_NOT_ALLOWED (the server judges the limit against
 * its own time at sync, D-044). With a limit of 0 that is every entry. A warning only; never a gate.
 */
export function nearBackdateLimit(occurredAt: string, now: Date, limitDays: number, timeZone: string): boolean {
  return dayInZone(occurredAt, timeZone) <= addDays(earliestAllowedDay(now, limitDays, timeZone), 1);
}

/**
 * The instant to send for a company-zone day (D-024). Today, the company's, is the moment of entry, so
 * a movement entered at 08:00 is not stamped midday, and the date input's `max` (also the company's
 * today) can never yield a future instant. Any other day is that company day's last millisecond (D-236): an entry made
 * late comes after everything recorded on its day, so goods received at 16:30 can be issued "that day" tomorrow. Two late
 * entries share the instant and keep the order they were entered in (`createdAt`).
 */
export function instantFor(date: string, now: Date, timeZone: string): string {
  if (date === dayInZone(now, timeZone)) return now.toISOString();
  try {
    return zonedDayBounds(date, timeZone).end.toISOString();
  } catch {
    // Blank or half-typed: not an instant, so the schema refuses it against the date.
    return date;
  }
}

/**
 * The instant to send for an entry. A correction whose date was left alone keeps the original's instant: re-deriving it
 * would restamp a movement dated today as "now" and any other day as its end, and moving it past a later issue (or
 * before its own issue) gets the replacement refused. Only a date the user changed goes through `instantFor`.
 */
export function occurredAtFor(date: string, now: Date, timeZone: string, originalOccurredAt?: string): string {
  if (originalOccurredAt && date === dayInZone(originalOccurredAt, timeZone)) return originalOccurredAt;
  return instantFor(date, now, timeZone);
}

/** Zod issue paths and the paths of a server 422 are the same thing; both end up against these fields. */
export function movementFieldErrors(fields: { path: string; code: string }[], changeMode = false): EntryErrors {
  const out: EntryErrors = {};
  for (const { path: raw, code } of fields) {
    // A correction's replacement is validated by the server under `replacement.`; its own top-level `reason` is the change's.
    const nested = raw.startsWith('replacement.');
    const path = nested ? raw.slice('replacement.'.length) : raw;
    const head = path.split('.')[0];
    if (head === 'reason') out[changeMode && !nested ? 'changeReason' : 'reason'] = true;
    else if (head === 'returnReason') out.returnReason = true;
    else if (head === 'returnNote') out.returnNote = true;
    else if (head === 'direction') out.direction = true;
    else if (head === 'qty') out.qty = true;
    else if (head === 'unitPrice' || head === 'unitCost') out.price = true;
    else if (head === 'projectId') out.project = true;
    else if (head === 'itemId') out.item = true;
    else if (head === 'expiryDate') out.expiry = true;
    else if (head === 'occurredAt') out[code === 'custom' ? 'future' : 'date'] = true;
  }
  return out;
}

/**
 * A server that refuses the date of a return from a given issue names the date alone. A `day` before the one it was entered on
 * is not in the future: it is before that issue.
 */
export function returnDateErrors(errors: EntryErrors, type: string, sourceId: unknown, day: string, entered: string): EntryErrors {
  if (!errors.future || type !== MovementType.RETURN_FROM_SITE || !sourceId || day >= entered) return errors;
  const { future: _future, ...others } = errors;
  return { ...others, beforeIssue: true };
}

/**
 * Checks the entry against the shared schemas the API uses (so the two cannot drift) and builds the
 * request body. The server repeats every check: this only saves a round trip and points at the field.
 * A future day needs no check of its own: the schema refuses the instant it becomes, and that issue maps to `future`.
 */
export function buildEntry(values: EntryValues, now: Date, timeZone: string): BuiltEntry {
  const errors: EntryErrors = {};
  const changeReason = values.changeReason === undefined ? undefined : values.changeReason.trim();
  if (changeReason !== undefined && !isValidReason(changeReason)) errors.changeReason = true;
  if (!values.date) return { ok: false, errors: { ...errors, date: true } };

  // Normalised here as well as in the inputs: this is the boundary that validates, and it is exported, so it must not
  // depend on every caller having cleaned the text first. Idempotent.
  const price = westernDigits(values.price).trim();
  const base = { projectId: values.projectId, itemId: values.itemId, qty: westernDigits(values.qty).trim(), occurredAt: occurredAtFor(values.date, now, timeZone, values.originalOccurredAt) };
  const note = values.returnNote?.trim();
  const supplier = values.supplier?.trim();
  const docNo = values.docNo?.trim();
  const paper = { ...(supplier ? { supplier } : {}), ...(docNo ? { docNo } : {}) };
  let body: EntryBody;
  switch (values.type) {
    case MovementType.OPENING_BALANCE:
      body = { ...base, unitCost: price };
      break;
    case MovementType.RECEIPT:
      // Blank means "price pending", which is its own state on the server, so the field is left out rather than sent empty.
      // A hidden field sends the stored price back as it was, which the server does not count as entering one.
      if (values.priceOffered) body = price ? { ...base, unitPrice: price } : base;
      else body = values.keptPrice ? { ...base, unitPrice: values.keptPrice } : base;
      body = { ...body, ...paper };
      if (values.customFields) body = { ...body, customFields: values.customFields };
      // Optional: blank is "no expiry date", so the field is left out rather than sent empty.
      if (values.expiryOffered && values.expiryDate?.trim()) body = { ...body, expiryDate: values.expiryDate.trim() };
      break;
    case MovementType.ISSUE: {
      const tags: Record<string, string> = {};
      for (const field of ['block', 'floor', 'apartment', 'element', 'supervisor'] as const) {
        const text = values.tags?.[field]?.trim();
        if (text) tags[field] = text;
      }
      body = { ...base, ...tags, ...(values.customFields ? { customFields: values.customFields } : {}) };
      break;
    }
    case MovementType.RETURN_FROM_SITE:
      body = {
        ...base,
        returnReason: values.returnReason ?? '',
        ...(note ? { returnNote: note } : {}),
        ...(values.sourceMovementId ? { sourceMovementId: values.sourceMovementId } : {}),
      };
      break;
    case MovementType.RETURN_TO_SUPPLIER:
      body = { ...base, returnReason: values.returnReason ?? '', ...(note ? { returnNote: note } : {}), ...paper };
      break;
    default: {
      const direction = values.direction ?? '';
      body = {
        ...base,
        // Blank is refused by the schema below, as any other missing value.
        direction: direction as 'IN' | 'OUT',
        reason: values.reason?.trim() ?? '',
        // An OUT leaves at the current average cost; the schema refuses a cost on it, so none is sent.
        ...(direction === 'IN' && values.priceOffered && price ? { unitCost: price } : {}),
      };
    }
  }
  const schema = movementInputByType[values.type] as unknown as {
    safeParse(v: unknown): { success: boolean; error?: { issues: { path: PropertyKey[]; code: string }[] } };
  };
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    Object.assign(errors, movementFieldErrors((parsed.error?.issues ?? []).map((i) => ({ path: String(i.path[0] ?? ''), code: i.code }))));
  }
  if (parsed.success && values.type === MovementType.RETURN_FROM_SITE && values.sourceOccurredAt && Date.parse(base.occurredAt) < Date.parse(values.sourceOccurredAt)) errors.beforeIssue = true;
  if (!parsed.success || Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, type: values.type, body, ...(changeReason !== undefined ? { changeReason } : {}) };
}

/**
 * Whether an issue of `qty` is larger than the cached `available`. An early warning only
 * (section 11): the server's own check is the one that refuses (section 7.2).
 */
export function exceedsAvailable(qty: string, available: string): boolean {
  if (!/^\d+(\.\d+)?$/.test(qty.trim())) return false;
  return dec(qty.trim()).greaterThan(dec(available));
}

const PLAIN_NUMBER = /^\d+(\.\d+)?$/;

/** What taking `qty` out of `available` leaves, or null while `qty` is not yet a number above zero that fits. */
export function stockLeft(available: string, qty: string): string | null {
  const text = qty.trim();
  if (!PLAIN_NUMBER.test(text) || dec(text).isZero()) return null;
  const left = dec(available).minus(dec(text));
  return left.isNegative() ? null : left.toString();
}

/** One more or one less than a typed quantity, never below zero (blank counts as zero); null for text that is not a number. */
export function stepQty(qty: string, by: 1 | -1): string | null {
  const text = qty.trim() || '0';
  if (!PLAIN_NUMBER.test(text)) return null;
  const next = dec(text).plus(by);
  return next.isNegative() ? '0' : next.toString();
}
