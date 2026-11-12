import { render, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CardRow } from '../api/queries';
import { initI18n, setLocale } from '../i18n';
import { CardTable } from './CardTable';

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

describe('CardTable dates', () => {
  // Nairobi, where the pilot customer works, is UTC+3 all year. Without a fixed zone this
  // asserts nothing on a UTC machine, which is where the suite usually runs.
  const original = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'Africa/Nairobi';
  });
  afterAll(() => {
    process.env.TZ = original;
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
