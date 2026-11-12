import { render, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CardRow } from '../api/queries';
import { initI18n, setLocale } from '../i18n';
import { CardTable, FIRST_PENDING_ROW_ID } from './CardTable';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const NAMES: Record<string, string> = { [P1]: 'Westlands', [P2]: 'Karen' };

const DASH = '—';

const row = (id: string, over: Partial<CardRow> = {}): CardRow => ({
  id,
  type: 'RECEIPT',
  direction: 'IN',
  projectId: P1,
  qty: '100',
  unitPrice: '700',
  unitCost: '700',
  totalValue: '70000',
  pricePending: false,
  occurredAt: '2026-11-03T12:00:00.000Z',
  voided: false,
  inBalance: true,
  negative: false,
  runningBalance: { qty: '100', avgCost: '700', value: '70000' },
  ...over,
});

/** The first cell of every body row, in order: the ledger's date column. */
const dates = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('cell')[0]?.textContent ?? '');

/** Every body row's cells, as text, in column order. */
const bodyCells = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('cell').map((c) => c.textContent ?? ''));

const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent ?? '');

describe('CardTable project attribution', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  const mixed = [row('m1', { projectId: P1 }), row('m2', { projectId: P2 })];

  /**
   * The consolidated card interleaves every project that holds the item against one combined
   * running balance. Without attribution a MANAGEMENT user sees three sites' rows as one site's.
   */
  it('names the project of every row when the scope is consolidated', () => {
    render(<CardTable rows={mixed} locale="en" projectName={(id) => NAMES[id] ?? '?'} />);
    expect(headers()).toContain('Project');
    expect(bodyCells().map((cells) => cells[1])).toEqual(['Westlands', 'Karen']);
  });

  it('leaves the column out when the card is scoped to one project, where it would say nothing', () => {
    render(<CardTable rows={mixed} locale="en" />);
    expect(headers()).not.toContain('Project');
    // Date, type, in, out, unit cost, value, running qty, running value: the project column is gone,
    // not merely blank.
    expect(bodyCells()[0]).toHaveLength(8);
  });

  it('shows a dash for a project it has no name for, rather than an id', () => {
    render(<CardTable rows={[row('m1', { projectId: P1 })]} locale="en" projectName={() => DASH} />);
    expect(bodyCells()[0]![1]).toBe(DASH);
    expect(bodyCells()[0]![1]).not.toContain(P1);
  });
});

describe('CardTable price entry', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  const settled = () => undefined;
  const rows = [
    row('priced'),
    row('pending-1', { pricePending: true, unitPrice: null }),
    row('pending-2', { pricePending: true, unitPrice: null }),
  ];
  const control = () => screen.queryAllByRole('button', { name: 'Enter price' });

  it('offers price entry on every pending receipt, and on no other row, to a user who may enter it', () => {
    render(<CardTable rows={rows} locale="en" canEnterPrice={() => true} onPriceSettled={settled} />);
    expect(headers()).toContain('Actions');
    expect(control()).toHaveLength(2);
    // The priced row's action cell is empty: the control follows the pending flag, not the column.
    expect(within(screen.getAllByRole('row')[1]!).queryByRole('button')).toBeNull();
  });

  /** "The UI hiding a button is not security" (section 4) -- but it must still hide it. */
  it('offers nothing, not a disabled control and not an empty column, when the user may not price the row', () => {
    render(<CardTable rows={rows} locale="en" canEnterPrice={() => false} onPriceSettled={settled} />);
    expect(control()).toHaveLength(0);
    expect(headers()).not.toContain('Actions');
  });

  it('offers nothing when the caller passes no permission rule at all', () => {
    render(<CardTable rows={rows} locale="en" onPriceSettled={settled} />);
    expect(control()).toHaveLength(0);
  });

  it('does not invite a price onto a voided receipt, which the balance does not count', () => {
    const voided = [row('v', { pricePending: true, unitPrice: null, voided: true, inBalance: false, runningBalance: null })];
    render(<CardTable rows={voided} locale="en" canEnterPrice={() => true} onPriceSettled={settled} />);
    expect(control()).toHaveLength(0);
  });

  it('anchors the first pending row for the notice to send the reader to, whoever is reading', () => {
    // No permission rule: a reader who cannot price still has to be able to find the row.
    render(<CardTable rows={rows} locale="en" />);
    const anchored = document.getElementById(FIRST_PENDING_ROW_ID);
    expect(anchored).not.toBeNull();
    expect(anchored).toBe(screen.getAllByRole('row')[2]);
    expect(anchored).toHaveAttribute('tabindex', '-1');
    // Exactly one: an id is unique, and the notice jumps to the first of them.
    expect(document.querySelectorAll(`#${FIRST_PENDING_ROW_ID}`)).toHaveLength(1);
  });

  it('anchors nothing when no row is waiting for a price', () => {
    render(<CardTable rows={[row('priced')]} locale="en" />);
    expect(document.getElementById(FIRST_PENDING_ROW_ID)).toBeNull();
  });
});

describe('CardTable dates', () => {
  // Nairobi, where the pilot customer works, is UTC+3 all year. Without a fixed zone this
  // asserts nothing on a UTC machine, which is where the suite usually runs.
  const original = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Africa/Nairobi';
  });
  afterAll(() => {
    // Deleted, not assigned: TZ is usually unset, and `process.env.TZ = undefined` leaves the
    // literal string "undefined", which ICU resolves as Etc/Unknown. A test about environment
    // hygiene must not leave the environment in a state it was never in.
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  /**
   * `movementBody.ts` sends today's movement as the actual instant of entry, so a storekeeper
   * recording at 01:00 in Nairobi stamps an instant that belongs to the previous UTC day. Slicing
   * the ISO string dates their own entry yesterday.
   */
  it("dates today's entry by the user's calendar day, not by the UTC day of the instant", () => {
    render(<CardTable rows={[row('m1', { occurredAt: '2026-11-03T22:00:00.000Z' })]} locale="en" />);
    expect(dates()).toEqual(['2026-11-04']);
  });

  /** The other shape: a back-dated row is sent as noon UTC, the same calendar day everywhere. */
  it('dates a back-dated noon-UTC row as that same calendar day', () => {
    render(<CardTable rows={[row('m1', { occurredAt: '2026-11-03T12:00:00.000Z' })]} locale="en" />);
    expect(dates()).toEqual(['2026-11-03']);
  });

  it('writes the day in Western digits and ISO order in Arabic (section 12)', async () => {
    await setLocale('ar');
    render(<CardTable rows={[row('m1', { occurredAt: '2026-11-03T22:00:00.000Z' })]} locale="ar" />);
    // Not toLocaleDateString: an Arabic locale renders Eastern Arabic-Indic digits, and
    // section 12 requires Western digits in both languages.
    expect(dates()).toEqual(['2026-11-04']);
    expect(dates()[0]).not.toMatch(/[٠-٩۰-۹]/);
  });
});
