import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayInZone, zonedDayBounds } from '@raseed/shared';
import { buildEntry, earliestAllowedDay, exceedsAvailable, instantFor, movementFieldErrors, nearBackdateLimit, type EntryValues, stepQty, stockLeft } from './movementBody';

/** The company zone for the arithmetic cases below. */
const TZ = 'UTC';
const localDay = (at: Date) => dayInZone(at, TZ);

const U = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-11-11T08:30:00.000Z');

describe('exceedsAvailable', () => {
  it('is false for exactly the available quantity: issuing all of it is allowed', () => {
    expect(exceedsAvailable('5', '5')).toBe(false);
    expect(exceedsAvailable('5.000', '5')).toBe(false);
  });

  it('is true for the smallest step above it, where a float would call 0.1 + 0.2 equal to 0.3', () => {
    expect(exceedsAvailable('5.001', '5')).toBe(true);
    expect(exceedsAvailable('0.3', '0.30000000000000004')).toBe(false);
  });

  it('says nothing about text that is not yet a quantity, rather than throwing while the user types', () => {
    for (const typed of ['', '.', '5.', 'abc', '-3', '1e3']) expect(exceedsAvailable(typed, '5')).toBe(false);
  });
});

describe('instantFor', () => {
  it('is the moment of entry for today and the end of the day for any other day', () => {
    expect(instantFor(localDay(NOW), NOW, TZ)).toBe(NOW.toISOString());
    expect(instantFor('2026-11-04', NOW, TZ)).toBe(zonedDayBounds('2026-11-04', TZ).end.toISOString());
  });

  it('puts a late entry after a delivery recorded that afternoon (D-236)', () => {
    const delivered = '2026-11-10T13:30:00.000Z'; // 16:30 in Nairobi
    expect(instantFor('2026-11-10', NOW, 'Africa/Nairobi') > delivered).toBe(true);
  });

  it('answers a blank or half-typed date with something the schema refuses, rather than throwing', () => {
    for (const typed of ['', '2026-02-30']) expect(Number.isNaN(Date.parse(instantFor(typed, NOW, TZ))) || instantFor(typed, NOW, TZ) === typed).toBe(true);
  });

  // D-024: "today" is the company's. 22:30Z on the 18th is the 19th in Nairobi, so the 19th is
  // today there (the moment of entry, never a future noon UTC) and the 18th is a past day.
  it("treats the company's today as today, even when the device's day differs", () => {
    const late = new Date('2026-11-18T22:30:00.000Z');
    expect(instantFor('2026-11-19', late, 'Africa/Nairobi')).toBe(late.toISOString());
    expect(instantFor('2026-11-18', late, 'Africa/Nairobi')).toBe('2026-11-18T20:59:59.999Z');
  });
});

describe('earliestAllowedDay', () => {
  it('counts whole days back in the given zone, so a day exactly N back is the first allowed', () => {
    expect(earliestAllowedDay(NOW, 7, 'UTC')).toBe('2026-11-04');
    expect(earliestAllowedDay(new Date('2026-11-11T00:00:00.000Z'), 7, 'UTC')).toBe('2026-11-04');
    expect(earliestAllowedDay(new Date('2026-11-11T23:59:59.999Z'), 7, 'UTC')).toBe('2026-11-04');
  });

  it("counts from the company's today, not the UTC one (D-024)", () => {
    // 21:30Z on the 19th is already the 20th in Nairobi, so one day back is the 19th.
    expect(earliestAllowedDay(new Date('2026-11-19T21:30:00.000Z'), 1, 'Africa/Nairobi')).toBe('2026-11-19');
    expect(earliestAllowedDay(new Date('2026-11-19T21:30:00.000Z'), 1, 'UTC')).toBe('2026-11-18');
  });

  it('crosses a month and a year boundary', () => {
    expect(earliestAllowedDay(new Date('2026-01-03T10:00:00.000Z'), 7, 'UTC')).toBe('2025-12-27');
  });
});

describe('buildEntry', () => {
  // The shared occurredAt refine reads the real Date.now(); pin it to NOW so "future" cannot rot.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const base: EntryValues = { type: 'RECEIPT', projectId: U, itemId: U, qty: '8', date: localDay(NOW), price: '', priceOffered: true };

  it('builds a receipt without a price when none was typed', () => {
    const built = buildEntry(base, NOW, TZ);
    expect(built.ok && built.body).not.toHaveProperty('unitPrice');
  });

  it('sends the supplier and the delivery note trimmed on a receipt and a return to supplier, and leaves out blanks', () => {
    const paper = { supplier: ' Bamburi ', docNo: ' DN-42 ' };
    const sent = { supplier: 'Bamburi', docNo: 'DN-42' };
    expect(buildEntry({ ...base, ...paper }, NOW, TZ)).toMatchObject({ ok: true, body: sent });
    expect(buildEntry({ ...base, ...paper, type: 'RETURN_TO_SUPPLIER', returnReason: 'EXCESS' }, NOW, TZ)).toMatchObject({ ok: true, body: sent });
    const without = expect.not.objectContaining({ supplier: expect.anything() });
    expect(buildEntry({ ...base, supplier: '  ', docNo: '' }, NOW, TZ)).toMatchObject({ ok: true, body: without });
    expect(buildEntry({ ...base, ...paper, type: 'ISSUE' }, NOW, TZ)).toMatchObject({ ok: true, body: without });
  });

  it('drops a price that was not on offer, whatever the field still holds', () => {
    const built = buildEntry({ ...base, price: '10', priceOffered: false }, NOW, TZ);
    expect(built.ok && built.body).not.toHaveProperty('unitPrice');
  });

  it('re-sends the kept price of a corrected receipt when the field is hidden, never the typed one (O3)', () => {
    const built = buildEntry({ ...base, price: '10', priceOffered: false, keptPrice: '12' }, NOW, TZ);
    expect(built.ok && (built.body as { unitPrice?: string }).unitPrice).toBe('12');
    // A price-pending receipt has no kept price, so its replacement stays pending.
    expect(buildEntry({ ...base, priceOffered: false, keptPrice: null }, NOW, TZ)).toMatchObject({ ok: true, body: expect.not.objectContaining({ unitPrice: expect.anything() }) });
  });

  it('accepts a free delivery priced at zero, which is not the same as no price', () => {
    const built = buildEntry({ ...base, price: '0' }, NOW, TZ);
    expect(built.ok && (built.body as { unitPrice?: string }).unitPrice).toBe('0');
  });

  it('refuses a future day with the future-date message, not a generic one', () => {
    expect(buildEntry({ ...base, date: '2026-11-13' }, NOW, TZ)).toEqual({ ok: false, errors: { future: true } });
  });

  it('reads Arabic-Indic and Eastern Arabic-Indic digits in the quantity and the price, whoever called it', () => {
    const arabic = buildEntry({ ...base, qty: '١٢٫٥', price: '٧٢٥' }, NOW, TZ);
    expect(arabic.ok && arabic.body).toMatchObject({ qty: '12.5', unitPrice: '725' });
    const eastern = buildEntry({ ...base, qty: '۸', price: '۷۲۵' }, NOW, TZ);
    expect(eastern.ok && eastern.body).toMatchObject({ qty: '8', unitPrice: '725' });
  });

  it('reads an Arabic-digit unit cost on an opening balance', () => {
    const built = buildEntry({ ...base, type: 'OPENING_BALANCE', price: '٧٠٠' }, NOW, TZ);
    expect(built.ok && built.body).toMatchObject({ unitCost: '700' });
  });

  it('refuses zero, which the API refuses too', () => {
    expect(buildEntry({ ...base, qty: '0' }, NOW, TZ)).toEqual({ ok: false, errors: { qty: true } });
  });

  describe('a correction or edit request (originalOccurredAt given)', () => {
    const occurredOf = (built: ReturnType<typeof buildEntry>) => (built.ok ? built.body.occurredAt : undefined);

    it("sends the original's instant verbatim when the date is untouched today, not the moment of entry", () => {
      const original = '2026-11-11T06:00:00.000Z';
      const built = buildEntry({ ...base, date: localDay(new Date(original)), originalOccurredAt: original }, NOW, TZ);
      expect(occurredOf(built)).toBe(original);
    });

    it("sends the original's instant verbatim when the date is an untouched past day, not noon UTC", () => {
      const original = '2026-11-05T15:00:00.000Z';
      const built = buildEntry({ ...base, date: localDay(new Date(original)), originalOccurredAt: original }, NOW, TZ);
      expect(occurredOf(built)).toBe(original);
    });

    it('still converts a date the user changed', () => {
      const original = '2026-11-05T15:00:00.000Z';
      expect(occurredOf(buildEntry({ ...base, date: '2026-11-06', originalOccurredAt: original }, NOW, TZ))).toBe(zonedDayBounds('2026-11-06', TZ).end.toISOString());
      expect(occurredOf(buildEntry({ ...base, date: localDay(NOW), originalOccurredAt: original }, NOW, TZ))).toBe(NOW.toISOString());
    });
  });
});

describe('movementFieldErrors', () => {
  it('maps the paths the API names, and ignores one it cannot place', () => {
    expect(movementFieldErrors([{ path: 'unitCost', code: 'x' }, { path: 'itemId', code: 'x' }, { path: 'cursor', code: 'x' }])).toEqual({
      price: true,
      item: true,
    });
  });

  const base: EntryValues = { type: 'RECEIPT', projectId: U, itemId: U, qty: '8', date: '2026-11-11', price: '', priceOffered: true };

  it('requires a note for OTHER, and sends the source only when one was chosen', () => {
    const ret: EntryValues = { ...base, type: 'RETURN_FROM_SITE', priceOffered: false, returnReason: 'OTHER' };
    const bad = buildEntry(ret, NOW, TZ);
    expect(!bad.ok && bad.errors).toEqual({ returnNote: true });
    const good = buildEntry({ ...ret, returnReason: 'DAMAGED', sourceMovementId: '' }, NOW, TZ);
    expect(good.ok && good.body).toMatchObject({ returnReason: 'DAMAGED' });
    expect(good.ok && good.body).not.toHaveProperty('sourceMovementId');
  });

  it('sends an adjustment cost for IN only and a change reason when one is asked for', () => {
    const adj: EntryValues = { ...base, type: 'ADJUSTMENT', direction: 'OUT', reason: 'Count', price: '5', changeReason: 'ab' };
    const refused = buildEntry(adj, NOW, TZ);
    expect(!refused.ok && refused.errors).toEqual({ changeReason: true });
    const out = buildEntry({ ...adj, changeReason: 'Miscounted' }, NOW, TZ);
    expect(out.ok && out.body).not.toHaveProperty('unitCost');
    expect(out.ok && out.changeReason).toBe('Miscounted');
    for (const direction of ['', undefined] as const) {
      expect(buildEntry({ ...adj, direction, changeReason: undefined }, NOW, TZ)).toMatchObject({ ok: false, errors: { direction: true } });
    }
    expect(buildEntry({ ...adj, direction: 'IN', changeReason: undefined }, NOW, TZ)).toMatchObject({ ok: true, body: { unitCost: '5' } });
  });
});

describe('nearBackdateLimit (B6)', () => {
  it('is true on the boundary day and the day after it, false inside them, in the company zone', () => {
    // Today is 2026-11-11 in UTC; a limit of 7 makes 2026-11-04 the earliest allowed day.
    expect(nearBackdateLimit('2026-11-04T12:00:00.000Z', NOW, 7, TZ)).toBe(true);
    expect(nearBackdateLimit('2026-11-05T12:00:00.000Z', NOW, 7, TZ)).toBe(true);
    expect(nearBackdateLimit('2026-11-06T12:00:00.000Z', NOW, 7, TZ)).toBe(false);
    expect(nearBackdateLimit(NOW.toISOString(), NOW, 7, TZ)).toBe(false);
  });

  it('with a limit of 0 every entry is near it: a next-day sync of today is already past the limit', () => {
    expect(nearBackdateLimit(NOW.toISOString(), NOW, 0, TZ)).toBe(true);
  });

  it('reads the day in the company zone, not UTC', () => {
    // 22:30 UTC on the 5th is already the 6th in Nairobi: inside the window there.
    expect(nearBackdateLimit('2026-11-05T22:30:00.000Z', NOW, 7, 'Africa/Nairobi')).toBe(false);
    expect(nearBackdateLimit('2026-11-05T22:30:00.000Z', NOW, 7, 'UTC')).toBe(true);
  });
});

describe('stockLeft and stepQty', () => {
  it('says what an issue leaves, and nothing for a quantity that is not one yet or does not fit', () => {
    expect(stockLeft('63', '45')).toBe('18');
    expect(stockLeft('0.3', '0.1')).toBe('0.2');
    expect(stockLeft('5', '5')).toBe('0');
    for (const qty of ['', '0', 'abc', '-1', '64']) expect(stockLeft('63', qty)).toBeNull();
  });

  it('steps by one, keeps decimals exact and never goes below zero', () => {
    expect(stepQty('', 1)).toBe('1');
    expect(stepQty('2.1', 1)).toBe('3.1');
    expect(stepQty('0.5', -1)).toBe('0');
    // Never replaces something typed that it cannot read.
    expect(stepQty('1,5', 1)).toBeNull();
  });
});
