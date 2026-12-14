import { MovementDirection, dec } from '@raseed/shared';
import { replay, type LedgerMovement, type ReplayResult } from '../valuation/replay';
import {
  compareLedger,
  EVENT_LEDGER_CAP,
  LOG_LINE_CAP,
  summarizeMismatches,
  type LedgerFinding,
  type ReconcileRow,
  type StoredBalance,
  type TransferLineCopy,
} from './ledger-reconcile';

/**
 * The pure ledger-vs-balance comparison (checklist 11, C7, D-122). Each case starts from a ledger whose stored figures
 * are exactly what `replay` computes, then drifts one stored number, and expects exactly that one finding.
 */
const day = (n: number) => new Date(Date.UTC(2026, 0, n));

interface Spec {
  id: string;
  type: LedgerMovement['type'];
  direction: LedgerMovement['direction'];
  qty: string;
  unitPrice?: string;
  sourceUnitCost?: string;
  voided?: boolean;
  voidsMovementId?: string;
  occurredAt: Date;
}

const toMovement = (s: Spec): LedgerMovement => ({
  id: s.id,
  type: s.type,
  direction: s.direction,
  qty: s.qty,
  unitPrice: s.unitPrice ?? null,
  pricePending: false,
  sourceUnitCost: s.sourceUnitCost ?? null,
  voided: s.voided ?? false,
  voidsMovementId: s.voidsMovementId ?? null,
  sourceMovementId: null,
  occurredAt: s.occurredAt,
  createdAt: s.occurredAt,
});

/** The ledger's rows with their stored figures written exactly as replay valued them (a healthy ledger). */
function healthy(specs: Spec[]): { rows: ReconcileRow[]; replayed: ReplayResult; balance: StoredBalance } {
  const replayed = replay(specs.map(toMovement));
  const valued = new Map(replayed.movements.map((m) => [m.id, m]));
  const rows = specs.map((s) => ({
    id: s.id,
    // A voided row keeps whatever it was last valued at; replay skips it, and so must the check.
    unitCost: valued.get(s.id)?.unitCost.toString() ?? '999',
    totalValue: valued.get(s.id)?.totalValue.toString() ?? '999',
    sourceUnitCost: s.sourceUnitCost ?? null,
  }));
  return { rows, replayed, balance: { qty: replayed.qty.toString(), avgCost: replayed.avgCost.toString(), value: replayed.value.toString() } };
}

/** Source ledger: 100 @ 800, 50 @ 860, a voided issue and its VOID, then a transfer out of 30. */
const source: Spec[] = [
  { id: 'r1', type: 'RECEIPT', direction: MovementDirection.IN, qty: '100', unitPrice: '800', occurredAt: day(1) },
  { id: 'r2', type: 'RECEIPT', direction: MovementDirection.IN, qty: '50', unitPrice: '860', occurredAt: day(2) },
  { id: 'i1', type: 'ISSUE', direction: MovementDirection.OUT, qty: '10', voided: true, occurredAt: day(3) },
  { id: 'v1', type: 'VOID', direction: MovementDirection.IN, qty: '10', voidsMovementId: 'i1', occurredAt: day(3) },
  { id: 'out', type: 'TRANSFER_OUT', direction: MovementDirection.OUT, qty: '30', occurredAt: day(4) },
];
/** Destination ledger: the transfer received at the source's average (820). */
const destination: Spec[] = [{ id: 'in', type: 'TRANSFER_IN', direction: MovementDirection.IN, qty: '30', sourceUnitCost: '820', occurredAt: day(5) }];

const line = (overrides: Partial<TransferLineCopy> = {}): TransferLineCopy => ({
  transferLineId: 'line-1',
  lineUnitCost: '820',
  outMovementId: 'out',
  outUnitCost: '820',
  inMovementId: 'in',
  ...overrides,
});

const fields = (found: { field: string }[]) => found.map((f) => f.field);

describe('compareLedger (C7, D-122)', () => {
  it('a clean ledger, voided rows and their VOID included, has no findings on either side of a transfer', () => {
    const src = healthy(source);
    expect(src.replayed.movements.find((m) => m.id === 'out')?.unitCost.toString()).toBe('820');
    expect(compareLedger(src.rows, src.balance, src.replayed, [line()])).toEqual([]);
    const dst = healthy(destination);
    expect(compareLedger(dst.rows, dst.balance, dst.replayed, [line()])).toEqual([]);
  });

  it('compares numbers, not strings: 820 and 820.0000 agree', () => {
    const src = healthy(source);
    const padded = src.rows.map((r) => ({ ...r, unitCost: r.unitCost === null ? null : dec(String(r.unitCost)).toFixed(4) }));
    expect(compareLedger(padded, { ...src.balance, qty: `${src.balance.qty}.000` }, src.replayed, [line({ lineUnitCost: '820.0000' })])).toEqual([]);
  });

  it('a drifted quantity is reported as balance.qty', () => {
    const src = healthy(source);
    const found = compareLedger(src.rows, { ...src.balance, qty: '121' }, src.replayed, [line()]);
    expect(found).toEqual([{ field: 'balance.qty', stored: '121', expected: '120' }]);
  });

  it('a drifted value is reported as balance.value (and only that)', () => {
    const src = healthy(source);
    expect(fields(compareLedger(src.rows, { ...src.balance, value: '1' }, src.replayed, [line()]))).toEqual(['balance.value']);
    expect(fields(compareLedger(src.rows, { ...src.balance, avgCost: '1' }, src.replayed, [line()]))).toEqual(['balance.avgCost']);
  });

  it('a missing balance row and an orphan one are findings', () => {
    const src = healthy(source);
    expect(fields(compareLedger(src.rows, null, src.replayed, [line()]))).toEqual(['balance.missing']);
    expect(fields(compareLedger([], { qty: '0', avgCost: '0', value: '0' }, replay([]), []))).toEqual(['balance.orphan']);
  });

  it("a live row's stale unitCost (and totalValue) is reported with the movement id", () => {
    const src = healthy(source);
    const rows = src.rows.map((r) => (r.id === 'r2' ? { ...r, unitCost: '850', totalValue: '42500' } : r));
    expect(compareLedger(rows, src.balance, src.replayed, [line()])).toEqual([
      { field: 'movement.unitCost', movementId: 'r2', stored: '850', expected: '860' },
      { field: 'movement.totalValue', movementId: 'r2', stored: '42500', expected: '43000' },
    ]);
    // A null stored cost on a live row is stale too.
    const nulls = src.rows.map((r) => (r.id === 'r1' ? { ...r, unitCost: null } : r));
    expect(compareLedger(nulls, src.balance, src.replayed, [line()])).toEqual([
      { field: 'movement.unitCost', movementId: 'r1', stored: null, expected: '800' },
    ]);
  });

  it('a stale TRANSFER_IN sourceUnitCost is reported on the destination ledger', () => {
    // The destination replayed with the stale copy is self-consistent; only the copy against its TRANSFER_OUT shows it.
    const stale = healthy([{ ...destination[0]!, sourceUnitCost: '800' }]);
    expect(compareLedger(stale.rows, stale.balance, stale.replayed, [line()])).toEqual([
      { field: 'movement.sourceUnitCost', movementId: 'in', stored: '800', expected: '820' },
    ]);
  });

  it('a stale TransferLine.unitCost is reported on the source ledger, with the line id', () => {
    const src = healthy(source);
    expect(compareLedger(src.rows, src.balance, src.replayed, [line({ lineUnitCost: '810' })])).toEqual([
      { field: 'transferLine.unitCost', transferLineId: 'line-1', movementId: 'out', stored: '810', expected: '820' },
    ]);
    // The destination ledger does not own the line: no double report.
    const dst = healthy(destination);
    expect(compareLedger(dst.rows, dst.balance, dst.replayed, [line({ lineUnitCost: '810' })])).toEqual([]);
  });

  it('a line whose TRANSFER_OUT is not live in this ledger, or with no TRANSFER_IN, checks nothing it cannot see', () => {
    const src = healthy(source);
    // In transit: no TRANSFER_IN yet.
    expect(compareLedger(src.rows, src.balance, src.replayed, [line({ inMovementId: null })])).toEqual([]);
    // Another ledger's line.
    expect(compareLedger(src.rows, src.balance, src.replayed, [line({ outMovementId: 'elsewhere', lineUnitCost: '1' })])).toEqual([]);
  });

  it('never reads a voided row: its stale stored cost is not a finding', () => {
    const src = healthy(source);
    const i1 = src.rows.find((r) => r.id === 'i1')!;
    expect([i1.unitCost, i1.totalValue]).toEqual(['999', '999']);
    expect(compareLedger(src.rows, src.balance, src.replayed, [line()])).toEqual([]);
  });
});

describe('summarizeMismatches (fix round 1: bounded alerts)', () => {
  const finding = (i: number, field: LedgerFinding['field'] = 'movement.unitCost'): LedgerFinding => ({
    projectId: 'p',
    itemId: `item-${String(i).padStart(3, '0')}`,
    field,
    movementId: `m-${i}`,
    stored: '1',
    expected: '2',
  });

  it('nothing to report: no line, no event', () => {
    expect(summarizeMismatches('c', [])).toEqual({ lines: [], event: null });
  });

  it('one finding: one line naming the ledger, one event with its count', () => {
    const { lines, event } = summarizeMismatches('c', [finding(1, 'balance.qty')]);
    expect(lines).toEqual(['reconcile mismatch company=c project=p item=item-001 field=balance.qty movement=m-1']);
    expect(event).toBe('ledger mismatch company=c findings=1 ledgers=1 fields=balance.qty:1 first=p:item-001');
  });

  it(`a systemic drift: ${LOG_LINE_CAP} lines and a count of the rest, ONE event with counts by field and ${EVENT_LEDGER_CAP} ledgers`, () => {
    const many = [
      ...Array.from({ length: 240 }, (_, i) => finding(i)),
      ...Array.from({ length: 10 }, (_, i) => finding(i, 'balance.value')),
    ];
    const { lines, event } = summarizeMismatches('c', many);
    expect(lines).toHaveLength(LOG_LINE_CAP + 1);
    expect(lines[LOG_LINE_CAP]).toBe('reconcile mismatch company=c: 50 more not logged (250 in all)');
    const first = Array.from({ length: EVENT_LEDGER_CAP }, (_, i) => `p:item-${String(i).padStart(3, '0')}`).join(',');
    expect(event).toBe(`ledger mismatch company=c findings=250 ledgers=240 fields=movement.unitCost:240,balance.value:10 first=${first} (+230 more)`);
  });
});
