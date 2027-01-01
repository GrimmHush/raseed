import { render as rtlRender, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { vi } from 'vitest';
import type { ReactElement } from 'react';
import { AuthProvider } from '../auth/AuthProvider';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CardRow } from '../api/queries';
import { initI18n, setLocale } from '../i18n';
import { CardTable, FIRST_PENDING_ROW_ID } from './CardTable';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const NAMES: Record<string, string> = { [P1]: 'Westlands', [P2]: 'Karen' };

const DASH = '—';
const ITEM = '33333333-3333-4333-8333-333333333333';
const NONE = { void: false, correct: false, requestEdit: false };
/** The company zone the card dates rows in (D-024). Nairobi: UTC+3 all year, the pilot customer's. */
const ZONE = 'Africa/Nairobi';

const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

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
  actions: NONE,
  voidReason: null,
  reason: null,
  returnReason: null,
  returnNote: null,
  transferId: null,
  docNo: null,
  supplier: null,
  expiryDate: null,
  block: null,
  floor: null,
  apartment: null,
  element: null,
  supervisor: null,
  customFields: null,
  changeRequested: false,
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

describe('CardTable, who and which paper (D-217)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('shows the supplier and the delivery note under the type', () => {
    render(<CardTable rows={[row('t1', { supplier: 'Bamburi', docNo: 'DN-42' })]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    expect(screen.getByRole('table')).toHaveTextContent('Supplier: Bamburi · Delivery note number: DN-42');
  });

  it("shows the entry's custom values, active fields only, by their label (D-237)", () => {
    const field = (key: string, labelEn: string) => ({ id: key, entity: 'MOVEMENT' as const, key, labelEn, labelAr: null, type: 'TEXT' as const, required: false, options: [], active: true, sortOrder: 0 });
    const fields = [field('truck', 'Truck plate'), field('gate', 'Gate')];
    render(<CardTable rows={[row('t1', { customFields: { truck: 'KDA 123X', gate: null, old: 'gone' } }), row('t2')]} locale="en" timeZone={ZONE} itemId={ITEM} customFields={fields} />);
    expect(screen.getByRole('table')).toHaveTextContent('Truck plate: KDA 123X');
    expect(screen.getByRole('table')).not.toHaveTextContent(/Gate|gone/);
  });

  it('says that a change was requested (D-218)', () => {
    render(<CardTable rows={[row('t1', { changeRequested: true }), row('t2')]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    expect(screen.getAllByText('Change requested')).toHaveLength(1);
  });

  it('names the project on a phone too', () => {
    render(<CardTable rows={[row('t1')]} locale="en" timeZone={ZONE} itemId={ITEM} projectName={(id) => NAMES[id]!} />);
    expect(screen.getByText('Westlands').closest('td')!.dataset['label']).toMatch(/^Project/);
  });
});

describe('CardTable scroll region', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('is a named region a keyboard user can tab to, holding the ledger (it always scrolls on a phone)', () => {
    render(<CardTable rows={[row('t1')]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    const region = screen.getByRole('region', { name: 'Table: Movements' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toHaveClass('overflow-x-auto');
    expect(region).toContainElement(screen.getByRole('table', { name: 'Movements' }));
    region.focus();
    expect(region).toHaveFocus();
  });

  it('is named in Arabic too', async () => {
    await setLocale('ar');
    render(<CardTable rows={[row('t1')]} locale="ar" timeZone={ZONE} itemId={ITEM} />);
    expect(screen.getByRole('region', { name: 'جدول: الحركات' })).toHaveAttribute('tabindex', '0');
  });
});

describe('CardTable type column', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  // The type is a badge (M12 Task 11): its text is the type's label, its icon is hidden, and each family has its own colour.
  it('shows each type as a badge whose text is the label and whose icon is hidden', () => {
    render(<CardTable rows={[row('t1'), row('t2', { direction: 'OUT', type: 'ISSUE' })]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    const badges = screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1]!.querySelector('svg')!.parentElement!);
    expect(badges.map((b) => b.textContent)).toEqual(['Receipt', 'Issue']);
    for (const badge of badges) expect(badge.querySelector(':scope > svg')).toHaveAttribute('aria-hidden', 'true');
    expect(badges[0]!.className).not.toBe(badges[1]!.className);
  });
});

describe('CardTable alignment', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  // Figures line up on their last digit (checklist 01); `text-end` is logical, so in Arabic they sit on the left.
  it('numeric columns are end-aligned', () => {
    const NUMERIC = new Set(['In', 'Out', 'Unit cost', 'Value', 'Balance quantity', 'Balance value']);
    // Every optional column present: project, place and actions.
    render(
      <CardTable
        rows={[row('t1', { block: 'A', actions: { ...NONE, void: true } }), row('t2', { direction: 'OUT', type: 'ISSUE' })]}
        locale="en" timeZone={ZONE} itemId={ITEM} projectName={(id) => NAMES[id] ?? DASH}
      />,
    );
    const names = headers();
    expect(names).toEqual(['Date', 'Project', 'Type', 'Location', 'In', 'Out', 'Unit cost', 'Value', 'Balance quantity', 'Balance value', 'Actions']);
    const align = (el: Element) => [el.classList.contains('text-end'), el.classList.contains('text-start')];
    screen.getAllByRole('columnheader').forEach((h, i) => {
      expect.soft(align(h), `header ${names[i]}`).toEqual(NUMERIC.has(names[i]!) ? [true, false] : [false, true]);
    });
    // A cell is end-aligned from `sm` up (STACK_TD_NUM): below it the row is a card and the label leads the value.
    const cellAlign = (el: Element) => [el.classList.contains('sm:text-end'), el.classList.contains('text-start')];
    for (const r of screen.getAllByRole('row').slice(1)) {
      within(r).getAllByRole('cell').forEach((c, i) => {
        expect.soft(cellAlign(c), `cell ${names[i]}`).toEqual(NUMERIC.has(names[i]!) ? [true, false] : [false, true]);
      });
    }
  });
});

describe('CardTable block / floor / element column', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('shows "Block A / 3 / slab" for a tagged row and nothing for an untagged one', () => {
    render(
      <CardTable
        rows={[row('t1', { block: 'Block A', floor: '3', element: 'slab' }), row('t2')]}
        locale="en"
        timeZone={ZONE}
        itemId={ITEM}
      />,
    );
    expect(headers()).toContain('Location');
    const cells = bodyCells();
    expect(cells[0]).toContain('Block A / 3 / slab');
    expect(cells[1]).not.toContain('Block A / 3 / slab');
  });

  it('keeps each part in its own direction, so an Arabic floor stays between a Latin block and a number', () => {
    render(<CardTable rows={[row('t1', { block: 'A', floor: 'الأول', element: '9' })]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    const cell = screen.getAllByRole('cell').find((c) => c.textContent === 'A / الأول / 9')!;
    expect([...cell.querySelectorAll('bdi')].map((b) => b.textContent)).toEqual(['A', 'الأول', '9']);
  });

  it('leaves out absent parts without stray separators', () => {
    render(<CardTable rows={[row('t1', { block: 'Block A', element: 'slab' })]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    expect(bodyCells()[0]).toContain('Block A / slab');
  });

  it('has no column when no row carries a tag', () => {
    render(<CardTable rows={[row('t1'), row('t2', { block: null, floor: null, element: null, apartment: '12' })]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    expect(headers()).not.toContain('Location');
  });
});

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
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={mixed} locale="en" projectName={(id) => NAMES[id] ?? '?'} />);
    expect(headers()).toContain('Project');
    expect(bodyCells().map((cells) => cells[1])).toEqual(['Westlands', 'Karen']);
  });

  it('leaves the column out when the card is scoped to one project, where it would say nothing', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={mixed} locale="en" />);
    expect(headers()).not.toContain('Project');
    // Date, type, in, out, unit cost, value, running qty, running value: the project column is gone,
    // not merely blank.
    expect(bodyCells()[0]).toHaveLength(8);
  });

  it('shows a dash for a project it has no name for, rather than an id', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('m1', { projectId: P1 })]} locale="en" projectName={() => DASH} />);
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
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={rows} locale="en" canEnterPrice={() => true} onPriceSettled={settled} />);
    expect(headers()).toContain('Actions');
    expect(control()).toHaveLength(2);
    // The priced row's action cell is empty: the control follows the pending flag, not the column.
    expect(within(screen.getAllByRole('row')[1]!).queryByRole('button')).toBeNull();
  });

  /** "The UI hiding a button is not security" (section 4) -- but it must still hide it. */
  it('offers nothing, not a disabled control and not an empty column, when the user may not price the row', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={rows} locale="en" canEnterPrice={() => false} onPriceSettled={settled} />);
    expect(control()).toHaveLength(0);
    expect(headers()).not.toContain('Actions');
  });

  it('offers nothing when the caller passes no permission rule at all', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={rows} locale="en" onPriceSettled={settled} />);
    expect(control()).toHaveLength(0);
  });

  it('does not invite a price onto a voided receipt, which the balance does not count', () => {
    const voided = [row('v', { pricePending: true, unitPrice: null, voided: true, inBalance: false, runningBalance: null })];
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={voided} locale="en" canEnterPrice={() => true} onPriceSettled={settled} />);
    expect(control()).toHaveLength(0);
  });

  it('anchors the first pending row for the notice to send the reader to, whoever is reading', () => {
    // No permission rule: a reader who cannot price still has to be able to find the row.
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={rows} locale="en" />);
    const anchored = document.getElementById(FIRST_PENDING_ROW_ID);
    expect(anchored).not.toBeNull();
    expect(anchored).toBe(screen.getAllByRole('row')[2]);
    expect(anchored).toHaveAttribute('tabindex', '-1');
    // Exactly one: an id is unique, and the notice jumps to the first of them.
    expect(document.querySelectorAll(`#${FIRST_PENDING_ROW_ID}`)).toHaveLength(1);
  });

  it('anchors nothing when no row is waiting for a price', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('priced')]} locale="en" />);
    expect(document.getElementById(FIRST_PENDING_ROW_ID)).toBeNull();
  });
});

describe('CardTable dates', () => {
  // D-024: rows are dated in the COMPANY's zone, never the reader's. The process zone is pinned to
  // UTC so a Nairobi date can only come from the zone the table was given: on a machine already in
  // Nairobi, the old local-day rendering and the company-zone one would look the same.
  const original = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'UTC';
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

  /** 22:30Z on the 18th is 01:30 on the 19th in Nairobi: the day the API's from=to=19 window counts it in. */
  it('dates a row by the company-zone day, whatever the process zone', () => {
    expect(new Date('2026-11-18T22:30:00.000Z').getDate()).toBe(18);
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('m1', { occurredAt: '2026-11-18T22:30:00.000Z' })]} locale="en" />);
    expect(dates()).toEqual(['2026-11-19']);
  });

  it('dates the same instant on the 18th for a UTC company', () => {
    render(<CardTable timeZone="UTC" itemId={ITEM} rows={[row('m1', { occurredAt: '2026-11-18T22:30:00.000Z' })]} locale="en" />);
    expect(dates()).toEqual(['2026-11-18']);
  });

  /** A back-dated row is sent as noon UTC, the same calendar day in the zones this product is sold in. */
  it('dates a back-dated noon-UTC row as that same calendar day', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('m1', { occurredAt: '2026-11-03T12:00:00.000Z' })]} locale="en" />);
    expect(dates()).toEqual(['2026-11-03']);
  });

  it('writes the day in Western digits and ISO order in Arabic (section 12)', async () => {
    await setLocale('ar');
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('m1', { occurredAt: '2026-11-03T22:00:00.000Z' })]} locale="ar" />);
    // Not toLocaleDateString: an Arabic locale renders Eastern Arabic-Indic digits, and
    // section 12 requires Western digits in both languages.
    expect(dates()).toEqual(['2026-11-04']);
    expect(dates()[0]).not.toMatch(/[٠-٩۰-۹]/);
  });
});

describe('CardTable row actions', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a row with actions.void shows Void; without, nothing', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('a', { actions: { ...NONE, void: true } }), row('b')]} locale="en" />);
    expect(screen.getAllByRole('button', { name: 'Void' })).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Correct' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Request change' })).not.toBeInTheDocument();
    // Nothing offered anywhere: no actions column either.
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toContain('Actions');
  });

  it('every action of a movement sits in one wrapping row, and each control keeps its touch target', () => {
    render(
      <CardTable
        timeZone={ZONE}
        itemId={ITEM}
        rows={[row('a', { actions: { void: true, correct: true, requestEdit: true } }), row('b', { actions: { ...NONE, void: true } })]}
        locale="en"
      />,
    );
    const containers = screen.getAllByTestId('row-actions');
    expect(containers).toHaveLength(2);
    expect(containers[0]!.className).toContain('flex-wrap');
    expect(within(containers[0]!).getByRole('button', { name: 'Void' })).toBeInTheDocument();
    expect(within(containers[0]!).getByRole('link', { name: 'Correct' })).toBeInTheDocument();
    expect(within(containers[0]!).getByRole('link', { name: 'Request change' })).toBeInTheDocument();
    for (const control of [...within(containers[0]!).getAllByRole('button'), ...within(containers[0]!).getAllByRole('link')]) {
      expect(control.className).toContain('coarse:min-h-11');
    }
  });

  it('offers no actions column when no row has an action', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('a')]} locale="en" />);
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Void' })).not.toBeInTheDocument();
  });

  it('a voided row is struck through and shows its reason', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('v', { voided: true, voidReason: 'Wrong item' })]} locale="en" />);
    const tr = screen.getAllByRole('row')[1]!;
    expect(tr.className).toContain('line-through');
    expect(within(tr).getByText('Voided')).toBeInTheDocument();
    expect(within(tr).getByText('Wrong item')).toBeInTheDocument();
  });

  it('a voided row has its type and figures struck through in the muted ink, its badge and reason kept', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('v', { voided: true, voidReason: 'Wrong item' }), row('ok')]} locale="en" />);
    const [, voidedRow, plainRow] = screen.getAllByRole('row');
    expect(voidedRow!.className).toContain('line-through');
    expect(voidedRow!.className).toContain('text-ink-subtle');
    expect(plainRow!.className).not.toContain('line-through');
    // The type pill is inline-flex, so the row's strike does not reach it: it carries its own.
    const typeLabel = within(voidedRow!).getByText('Receipt');
    expect(typeLabel.className).toContain('line-through');
    expect(typeLabel.parentElement!.className).toContain('text-ink-subtle');
    expect(within(plainRow!).getByText('Receipt').className).not.toContain('line-through');
    // The Voided badge is the explanation, so it is not struck.
    expect(within(voidedRow!).getByText('Voided').className).not.toContain('line-through');
    expect(within(voidedRow!).getByText('Wrong item').closest('span')!.className).toContain('no-underline');
  });

  it('a voided row reads the same in Arabic', async () => {
    await setLocale('ar');
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('v', { voided: true, voidReason: 'صنف خاطئ' })]} locale="ar" />);
    const tr = screen.getAllByRole('row')[1]!;
    expect(tr.className).toContain('line-through');
    expect(within(tr).getByText('ملغاة')).toBeInTheDocument();
    expect(within(tr).getByText('صنف خاطئ')).toBeInTheDocument();
  });

  it('keeps the date on one line and sets the running quantity apart, header and cells', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('a')]} locale="en" />);
    expect(screen.getByRole('cell', { name: '2026-11-03' }).className).toContain('whitespace-nowrap');
    const head = screen.getByRole('columnheader', { name: 'Balance quantity' });
    const cell = screen.getByTestId('running-qty');
    for (const el of [head, cell]) expect(el.className).toContain('bg-brand-50');
    expect(cell.className).toContain('font-semibold');
  });

  it('a transfer row links to its transfer', () => {
    render(<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('t', { transferId: 'tr-1' })]} locale="en" />);
    expect(screen.getByRole('link', { name: 'View transfer' })).toHaveAttribute('href', '/transfers/tr-1');
  });

  it('Correct and Request change link to their screens carrying the movement as router state', () => {
    function Probe() {
      const location = useLocation();
      return <pre data-testid="probe">{location.pathname + JSON.stringify(location.state)}</pre>;
    }
    rtlRender(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<CardTable timeZone={ZONE} itemId={ITEM} rows={[row('m9', { actions: { void: false, correct: true, requestEdit: true }, supervisor: 'Hassan', customFields: { gate: 'North' } })]} locale="en" />} />
          <Route path="*" element={<Probe />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Correct' })).toHaveAttribute('href', '/movements/m9/correct');
    expect(screen.getByRole('link', { name: 'Request change' })).toHaveAttribute('href', '/movements/m9/request-edit');
    fireEvent.click(screen.getByRole('link', { name: 'Correct' }));
    const shown = screen.getByTestId('probe').textContent ?? '';
    expect(shown.startsWith('/movements/m9/correct')).toBe(true);
    const state = JSON.parse(shown.slice('/movements/m9/correct'.length)) as { movement: Record<string, unknown> };
    expect(state.movement).toMatchObject({ id: 'm9', type: 'RECEIPT', projectId: P1, itemId: ITEM, qty: '100', unitPrice: '700', direction: 'IN', supervisor: 'Hassan', customFields: { gate: 'North' } });
  });

  it('Void opens the dialog, posts the reason and tells the caller', async () => {
    const mock = stubApi({
      '/auth/refresh': reply(200, {
        accessToken: 't',
        user: { id: 'u', name: 'S', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
        company: { id: 'c', name: 'Co', defaultLocale: 'en' },
      }),
      '/movements/a/void': reply(201, {}),
    });
    const voided = vi.fn();
    rtlRender(
      <AuthProvider>
        <MemoryRouter>
          <CardTable timeZone={ZONE} itemId={ITEM} rows={[row('a', { actions: { ...NONE, void: true } })]} locale="en" onVoided={voided} />
        </MemoryRouter>
      </AuthProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Void' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Entered twice' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void movement' }));
    await waitFor(() => expect(voided).toHaveBeenCalled());
    expect(bodyOf(callsTo(mock, '/movements/a/void')[0])).toEqual({ reason: 'Entered twice' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('CardTable on a phone', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
  });

  it('a ledger row keeps table roles and labels date, quantity and running quantity for the card view', () => {
    render(<CardTable rows={[row('r1')]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    const cells = within(screen.getAllByRole('row')[1]!).getAllByRole('cell');
    expect(cells[0]).toHaveAttribute('data-label', 'Date');
    expect(cells[0]).toHaveTextContent(/^2026-11-03$/);
    // The card's first line, which names itself.
    expect(cells[1]).not.toHaveAttribute('data-label');
    expect(cells.find((c) => c.getAttribute('data-cell') === 'qty')).toHaveAttribute('data-label', 'In');
    expect(screen.getByTestId('running-qty')).toHaveAttribute('data-label', 'Balance quantity');
    // The label is generated content: the cell's text is still the value alone.
    expect(screen.getByTestId('running-qty')).toHaveTextContent(/^100$/);
  });

  it("an issue's card shows its quantity under Out, a receipt's under In", () => {
    render(<CardTable rows={[row('r1'), row('i1', { type: 'ISSUE', direction: 'OUT', qty: '5' })]} locale="en" timeZone={ZONE} itemId={ITEM} />);
    const [receipt, issue] = screen.getAllByRole('row').slice(1).map((r) => r.querySelector('[data-cell="qty"]')!);
    expect(receipt).toHaveAttribute('data-label', 'In');
    expect(issue).toHaveAttribute('data-label', 'Out');
    expect(issue).toHaveTextContent(/^5$/);
    // The empty other column carries no label and is hidden on a card.
    const empty = screen.getAllByRole('row')[2]!.querySelectorAll('td[role="cell"]:not([data-cell])');
    const emptyIn = [...empty].find((c) => c.textContent === '')!;
    expect(emptyIn).not.toHaveAttribute('data-label');
    expect(emptyIn.className).toContain('hidden');
  });

  it('the card leaves cost and value to wider screens', () => {
    render(<CardTable rows={[row('r1')]} locale="en" timeZone={ZONE} itemId={ITEM} projectName={(id) => NAMES[id]!} />);
    const r = screen.getAllByRole('row')[1]!;
    for (const el of [screen.getByTestId('running-value'), ...within(r).getAllByRole('cell').filter((c) => /700|70,000/.test(c.textContent ?? '') && c.getAttribute('data-testid') !== 'running-qty')]) {
      expect(el.className).toContain('hidden');
      expect(el).not.toHaveAttribute('data-label');
    }
    expect(screen.getByTestId('running-qty').className).not.toContain('hidden');
  });
});
