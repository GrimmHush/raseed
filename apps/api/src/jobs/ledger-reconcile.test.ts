import { Logger } from '@nestjs/common';
import { MovementDirection, dec } from '@raseed/shared';
import * as errorReporter from '../common/errors/error-reporter';
import type { PrismaService } from '../prisma/prisma.service';
import { systemTenantContext, tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import type { ValuationService } from '../valuation/valuation.service';
import { WHOLE_LEDGER, ZERO_STATE, replay, replayFrom, type LedgerMovement, type ReplayResult } from '../valuation/replay';
import {
  compareCheckpoints,
  compareLedger,
  EVENT_LEDGER_CAP,
  isTrusted,
  LedgerReconcileJob,
  LOG_LINE_CAP,
  RECHECK_ITEM_CAP,
  summarizeMismatches,
  unconfirmedLines,
  type LedgerFinding,
  type ReconcileRow,
  type StoredBalance,
  type StoredCheckpoint,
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
    ...toMovement(s),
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
  inMovementIds: ['in'],
  ...overrides,
});

const fields = (found: { field: string }[]) => found.map((f) => f.field);

/** No stored checkpoints, under a stamped balance: what every case before M24's checkpoint check compares with. */
const NO_CHECKPOINTS = { trusted: true, rows: [] } as const;

/** The checkpoints a full replay stores every `every` contributing rows, as `ledger_checkpoints` holds them. */
function storedCheckpoints(rows: readonly LedgerMovement[], every: number): StoredCheckpoint[] {
  return replayFrom(ZERO_STATE, rows, { ...WHOLE_LEDGER, checkpointEvery: every }).checkpoints.map((c) => ({
    movementId: c.id,
    rowsFolded: c.state.rowsFolded,
    qty: c.state.qty.toFixed(3),
    avgCost: c.state.avgCost.toFixed(),
    pricePendingCount: c.state.pricePendingCount,
  }));
}

describe('compareLedger (C7, D-122)', () => {
  it('a clean ledger, voided rows and their VOID included, has no findings on either side of a transfer', () => {
    const src = healthy(source);
    expect(src.replayed.movements.find((m) => m.id === 'out')?.unitCost.toString()).toBe('820');
    expect(compareLedger(src.rows, src.balance, src.replayed, [line()], NO_CHECKPOINTS)).toEqual([]);
    const dst = healthy(destination);
    expect(compareLedger(dst.rows, dst.balance, dst.replayed, [line()], NO_CHECKPOINTS)).toEqual([]);
  });

  it('compares numbers, not strings: 820 and 820.0000 agree', () => {
    const src = healthy(source);
    const padded = src.rows.map((r) => ({ ...r, unitCost: r.unitCost === null ? null : dec(String(r.unitCost)).toFixed(4) }));
    expect(compareLedger(padded, { ...src.balance, qty: `${src.balance.qty}.000` }, src.replayed, [line({ lineUnitCost: '820.0000' })], NO_CHECKPOINTS)).toEqual([]);
  });

  it('a drifted quantity is reported as balance.qty', () => {
    const src = healthy(source);
    const found = compareLedger(src.rows, { ...src.balance, qty: '121' }, src.replayed, [line()], NO_CHECKPOINTS);
    expect(found).toEqual([{ field: 'balance.qty', stored: '121', expected: '120' }]);
  });

  it('a drifted value is reported as balance.value (and only that)', () => {
    const src = healthy(source);
    expect(fields(compareLedger(src.rows, { ...src.balance, value: '1' }, src.replayed, [line()], NO_CHECKPOINTS))).toEqual(['balance.value']);
    expect(fields(compareLedger(src.rows, { ...src.balance, avgCost: '1' }, src.replayed, [line()], NO_CHECKPOINTS))).toEqual(['balance.avgCost']);
  });

  it('a missing balance row and an orphan one are findings', () => {
    const src = healthy(source);
    expect(fields(compareLedger(src.rows, null, src.replayed, [line()], NO_CHECKPOINTS))).toEqual(['balance.missing']);
    expect(fields(compareLedger([], { qty: '0', avgCost: '0', value: '0' }, replay([]), [], NO_CHECKPOINTS))).toEqual(['balance.orphan']);
  });

  it("a live row's stale unitCost (and totalValue) is reported with the movement id", () => {
    const src = healthy(source);
    const rows = src.rows.map((r) => (r.id === 'r2' ? { ...r, unitCost: '850', totalValue: '42500' } : r));
    expect(compareLedger(rows, src.balance, src.replayed, [line()], NO_CHECKPOINTS)).toEqual([
      { field: 'movement.unitCost', movementId: 'r2', stored: '850', expected: '860' },
      { field: 'movement.totalValue', movementId: 'r2', stored: '42500', expected: '43000' },
    ]);
    // A null stored cost on a live row is stale too.
    const nulls = src.rows.map((r) => (r.id === 'r1' ? { ...r, unitCost: null } : r));
    expect(compareLedger(nulls, src.balance, src.replayed, [line()], NO_CHECKPOINTS)).toEqual([
      { field: 'movement.unitCost', movementId: 'r1', stored: null, expected: '800' },
    ]);
  });

  it('a stale TRANSFER_IN sourceUnitCost is reported on the destination ledger', () => {
    // The destination replayed with the stale copy is self-consistent; only the copy against its TRANSFER_OUT shows it.
    const stale = healthy([{ ...destination[0]!, sourceUnitCost: '800' }]);
    expect(compareLedger(stale.rows, stale.balance, stale.replayed, [line()], NO_CHECKPOINTS)).toEqual([
      { field: 'movement.sourceUnitCost', movementId: 'in', stored: '800', expected: '820' },
    ]);
  });

  it('a line received in parts has every TRANSFER_IN checked: a drift on the second alone is reported (D-239)', () => {
    const second: Spec = { id: 'in2', type: 'TRANSFER_IN', direction: MovementDirection.IN, qty: '5', sourceUnitCost: '820', occurredAt: day(6) };
    const both = line({ inMovementIds: ['in', 'in2'] });
    const clean = healthy([...destination, second]);
    expect(compareLedger(clean.rows, clean.balance, clean.replayed, [both], NO_CHECKPOINTS)).toEqual([]);
    const drifted = healthy([...destination, { ...second, sourceUnitCost: '800' }]);
    expect(compareLedger(drifted.rows, drifted.balance, drifted.replayed, [both], NO_CHECKPOINTS)).toEqual([
      { field: 'movement.sourceUnitCost', movementId: 'in2', stored: '800', expected: '820' },
    ]);
  });

  it('a stale TransferLine.unitCost is reported on the source ledger, with the line id', () => {
    const src = healthy(source);
    expect(compareLedger(src.rows, src.balance, src.replayed, [line({ lineUnitCost: '810' })], NO_CHECKPOINTS)).toEqual([
      { field: 'transferLine.unitCost', transferLineId: 'line-1', movementId: 'out', stored: '810', expected: '820' },
    ]);
    // The destination ledger does not own the line: no double report.
    const dst = healthy(destination);
    expect(compareLedger(dst.rows, dst.balance, dst.replayed, [line({ lineUnitCost: '810' })], NO_CHECKPOINTS)).toEqual([]);
  });

  it('a line whose TRANSFER_OUT is not live in this ledger, or with no TRANSFER_IN, checks nothing it cannot see', () => {
    const src = healthy(source);
    // In transit: no TRANSFER_IN yet.
    expect(compareLedger(src.rows, src.balance, src.replayed, [line({ inMovementIds: [] })], NO_CHECKPOINTS)).toEqual([]);
    // Another ledger's line.
    expect(compareLedger(src.rows, src.balance, src.replayed, [line({ outMovementId: 'elsewhere', lineUnitCost: '1' })], NO_CHECKPOINTS)).toEqual([]);
  });

  it('never reads a voided row: its stale stored cost is not a finding', () => {
    const src = healthy(source);
    const i1 = src.rows.find((r) => r.id === 'i1')!;
    expect([i1.unitCost, i1.totalValue]).toEqual(['999', '999']);
    expect(compareLedger(src.rows, src.balance, src.replayed, [line()], NO_CHECKPOINTS)).toEqual([]);
  });

  describe('stored checkpoints (M24, D-195)', () => {
    /** A pending receipt ahead of the source ledger, so a checkpoint's pending count is not always 0. */
    const pendingFirst: Spec[] = [{ id: 'p0', type: 'RECEIPT', direction: MovementDirection.IN, qty: '5', occurredAt: day(1) }, ...source];

    /** The ledger with p0 price-pending, its stored figures as replayed, and a checkpoint stored after every row. */
    function ledgerWithCheckpoints() {
      // `toMovement` marks nothing pending; p0 has no price, so it is marked here. It enters at 0 either way, so the
      // stored costs `healthy` wrote still match.
      const rows = healthy(pendingFirst).rows.map((r) => (r.id === 'p0' ? { ...r, pricePending: true } : r));
      const replayed = replay(rows);
      const balance = { qty: replayed.qty.toString(), avgCost: replayed.avgCost.toString(), value: replayed.value.toString() };
      return { rows, replayed, balance, stored: storedCheckpoints(rows, 1) };
    }

    it('a clean set of checkpoints, and a missing one, are not findings', () => {
      const { rows, replayed, balance, stored } = ledgerWithCheckpoints();
      expect(stored.map((c) => `${c.movementId} ${c.rowsFolded} ${c.qty} ${c.avgCost} ${c.pricePendingCount}`)).toEqual([
        'p0 1 5.000 0 1',
        'r1 2 105.000 761.9047619047619047619047619 1',
        'r2 3 155.000 793.5483870967741935483870968 1',
        'out 4 125.000 793.5483870967741935483870968 1',
      ]);
      expect(compareLedger(rows, balance, replayed, [line({ outUnitCost: '793.5484', lineUnitCost: '793.5484' })], { trusted: true, rows: stored })).toEqual([]);
      // Only every third one stored, as K = 3 would: the others missing is how a ledger is, not drift.
      expect(compareLedger(rows, balance, replayed, [], { trusted: true, rows: stored.filter((c) => c.rowsFolded % 3 === 0) })).toEqual([]);
      // `storedCheckpoints` agrees with the format used here.
      expect(storedCheckpoints(source.map(toMovement), 1).map((c) => c.movementId)).toEqual(['r1', 'r2', 'out']);
    });

    it('reports a stored checkpoint whose qty, average or pending count differs from a fresh replay', () => {
      const { rows, replayed, balance, stored } = ledgerWithCheckpoints();
      const drifted = stored.map((c) => {
        if (c.movementId === 'r1') return { ...c, qty: '106.000' };
        if (c.movementId === 'r2') return { ...c, avgCost: '793.5483870967741935483870967' };
        if (c.movementId === 'out') return { ...c, pricePendingCount: 0, rowsFolded: 5 };
        return c;
      });
      expect(compareLedger(rows, balance, replayed, [], { trusted: true, rows: drifted })).toEqual([
        { field: 'checkpoint.qty', movementId: 'r1', stored: '106.000', expected: '105' },
        { field: 'checkpoint.avgCost', movementId: 'r2', stored: '793.5483870967741935483870967', expected: '793.5483870967741935483870968' },
        { field: 'checkpoint.pricePendingCount', movementId: 'out', stored: '0', expected: '1' },
        { field: 'checkpoint.rowsFolded', movementId: 'out', stored: '5', expected: '4' },
      ]);
      // Numbers, not strings: 105 and 105.000 agree.
      expect(compareLedger(rows, balance, replayed, [], { trusted: true, rows: stored.map((c) => ({ ...c, qty: `${c.qty}0` })) })).toEqual([]);
    });

    it('reports a checkpoint at a voided row as checkpoint.orphan', () => {
      const { rows, replayed, balance, stored } = ledgerWithCheckpoints();
      // i1 is voided and v1 cancels it: neither contributes, so a full replay never takes a state after either.
      const orphan: StoredCheckpoint = { movementId: 'i1', rowsFolded: 3, qty: '145.000', avgCost: '793.5483870967741935483870968', pricePendingCount: 1 };
      expect(compareLedger(rows, balance, replayed, [], { trusted: true, rows: [...stored, orphan] })).toEqual([
        { field: 'checkpoint.orphan', movementId: 'i1', stored: '145.000', expected: null },
      ]);
    });

    it('ignores checkpoints when the balance is not stamped', () => {
      const { rows, replayed, balance, stored } = ledgerWithCheckpoints();
      const drifted = [...stored.map((c) => ({ ...c, qty: '1' })), { ...stored[0]!, movementId: 'i1' }];
      // An unstamped balance means a previous release wrote the ledger last: its checkpoints are never read, so they are
      // not judged either.
      expect(compareLedger(rows, balance, replayed, [], { trusted: false, rows: drifted })).toEqual([]);
      // The same rows under a stamped balance are findings: the flag is what decides.
      expect(fields(compareLedger(rows, balance, replayed, [], { trusted: true, rows: drifted }))).toContain('checkpoint.orphan');
    });
  });
});

describe('isTrusted (M24, D-195; Task 5 minor 1)', () => {
  const at = new Date('2026-12-19T10:00:00.123Z');

  it('trusts a balance whose checkpointStamp equals its updatedAt', () => {
    expect(isTrusted({ updatedAt: at, checkpointStamp: new Date(at.getTime()) })).toBe(true);
  });

  it('does not trust a NULL stamp, a stamp 1 ms off either way, or a missing balance row', () => {
    expect(isTrusted({ updatedAt: at, checkpointStamp: null })).toBe(false);
    expect(isTrusted({ updatedAt: new Date(at.getTime() + 1), checkpointStamp: at })).toBe(false);
    expect(isTrusted({ updatedAt: at, checkpointStamp: new Date(at.getTime() + 1) })).toBe(false);
    expect(isTrusted(null)).toBe(false);
  });
});

describe('compareCheckpoints (M24 final review I1: shared with valuation:recompute)', () => {
  it('is the checkpoint branch of compareLedger: the same findings for the same rows', () => {
    const rows = source.map(toMovement);
    const stored = storedCheckpoints(rows, 1).map((c) => (c.movementId === 'r2' ? { ...c, qty: '1' } : c));
    expect(compareCheckpoints(rows, stored)).toEqual([{ field: 'checkpoint.qty', movementId: 'r2', stored: '1', expected: '150' }]);
    expect(compareCheckpoints(rows, storedCheckpoints(rows, 1))).toEqual([]);
    expect(compareCheckpoints(rows, [])).toEqual([]);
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

describe('unconfirmed suspects (FR-M4, M16)', () => {
  it('unconfirmedLines: a count per cause, the busy-lock line unchanged, nothing for zero', () => {
    expect(unconfirmedLines('c', { busy: 0, pastCap: 0 })).toEqual([]);
    expect(unconfirmedLines('c', { busy: 2, pastCap: 0 })).toEqual(['reconcile unconfirmed company=c items=2: a ledger lock was busy for 3s; checked again next run']);
    expect(unconfirmedLines('c', { busy: 0, pastCap: 10 })).toEqual([
      `reconcile unconfirmed company=c items=10: suspect items past the re-check cap of ${RECHECK_ITEM_CAP}; not counted until a run re-checks them`,
    ]);
  });

  /**
   * runCompany with the scan and the re-check stubbed: 60 suspect items, of which the first RECHECK_ITEM_CAP are
   * re-checked under their locks and come back clean (a write passed between two scans). The 10 past the cap were
   * reported as findings before FR-M4 and failed the heartbeat; now they are one unconfirmed line and no finding.
   */
  async function run(recheckFinds: (itemIds: string[]) => number) {
    const items = Array.from({ length: RECHECK_ITEM_CAP + 10 }, (_, i) => `item-${String(i).padStart(3, '0')}`);
    const db = { $executeRaw: jest.fn(async () => 0) };
    const prisma = { db } as unknown as PrismaService;
    const lockItems = jest.fn(async (ids: readonly string[]) => [...ids]);
    const job = new LedgerReconcileJob(prisma, { lockItems } as unknown as ValuationService);
    const internals = job as unknown as { ledgerKeys: () => Promise<unknown>; check: (keys: { itemId: string }[]) => Promise<unknown> };
    jest.spyOn(internals, 'ledgerKeys').mockResolvedValue(items.map((itemId) => ({ projectId: 'p', itemId })));
    let calls = 0;
    jest.spyOn(internals, 'check').mockImplementation(async (keys) => {
      calls += 1;
      const ids = keys.map((k) => k.itemId);
      const drifted = calls === 1 ? ids : ids.slice(0, recheckFinds(ids));
      return drifted.map((itemId) => ({ projectId: 'p', itemId, field: 'balance.qty', stored: '1', expected: '0' }));
    });
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const reports: unknown[] = [];
    jest.spyOn(errorReporter, 'getErrorReporter').mockReturnValue({ report: (err) => reports.push(err) });
    try {
      const ctx = { ...systemTenantContext('c'), db } as unknown as TenantContext;
      const result = await tenantStorage.run(ctx, () => job.runCompany('c'));
      await result.afterCommit?.();
      return { findings: result.findings, locked: lockItems.mock.calls.flatMap((c) => c[0]), lines: warn.mock.calls.map((c) => String(c[0])), reports };
    } finally {
      jest.restoreAllMocks();
    }
  }

  it('suspects past the cap are not findings: a clean re-check of the first 50 answers 0 findings, one unconfirmed line, no event', async () => {
    const { findings, locked, lines, reports } = await run(() => 0);
    expect(findings).toBe(0);
    expect(locked).toHaveLength(RECHECK_ITEM_CAP);
    expect(lines).toEqual([
      `reconcile unconfirmed company=c items=10: suspect items past the re-check cap of ${RECHECK_ITEM_CAP}; not counted until a run re-checks them`,
    ]);
    expect(reports).toEqual([]);
  });

  it('a drift the re-check confirms is still a finding, and the tail past the cap is still only counted', async () => {
    const { findings, lines, reports } = await run(() => 3);
    expect(findings).toBe(3);
    expect(lines.filter((l) => l.startsWith('reconcile mismatch'))).toHaveLength(3);
    expect(lines.filter((l) => l.startsWith('reconcile unconfirmed'))).toEqual([
      `reconcile unconfirmed company=c items=10: suspect items past the re-check cap of ${RECHECK_ITEM_CAP}; not counted until a run re-checks them`,
    ]);
    expect(reports).toHaveLength(1);
  });
});
