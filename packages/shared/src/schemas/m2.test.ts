import { describe, expect, it } from 'vitest';
import {
  createAdjustmentSchema,
  createEditRequestSchema,
  createReturnFromSiteSchema,
  dispatchTransferSchema,
  receiveRestSchema,
  receiveTransferSchema,
} from '../index';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const base = { projectId: id(1), itemId: id(2), qty: '1', occurredAt: '2026-01-01T00:00:00Z' };
const paths = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
  r.error?.issues.map((i) => i.path) ?? [];

describe('createAdjustmentSchema', () => {
  it('rejects a missing reason', () => {
    expect(createAdjustmentSchema.safeParse({ ...base, direction: 'IN' }).success).toBe(false);
  });
  it('rejects unitCost on an OUT adjustment at path unitCost', () => {
    const r = createAdjustmentSchema.safeParse({
      ...base,
      direction: 'OUT',
      reason: 'stock count',
      unitCost: '1',
    });
    expect(r.success).toBe(false);
    expect(paths(r)).toContainEqual(['unitCost']);
  });
  it('accepts an IN adjustment without unitCost', () => {
    expect(
      createAdjustmentSchema.safeParse({ ...base, direction: 'IN', reason: 'stock count' }).success,
    ).toBe(true);
  });
});

describe('createReturnFromSiteSchema', () => {
  it('rejects OTHER with no note at path returnNote', () => {
    const r = createReturnFromSiteSchema.safeParse({ ...base, returnReason: 'OTHER' });
    expect(r.success).toBe(false);
    expect(paths(r)).toContainEqual(['returnNote']);
  });
  it('accepts a reason other than OTHER without a note', () => {
    expect(createReturnFromSiteSchema.safeParse({ ...base, returnReason: 'EXCESS' }).success).toBe(
      true,
    );
  });
});

describe('dispatchTransferSchema', () => {
  const ok = {
    fromProjectId: id(1),
    toProjectId: id(3),
    occurredAt: '2026-01-01T00:00:00Z',
    lines: [{ itemId: id(2), qty: '1' }],
  };
  it('accepts a valid dispatch', () => {
    expect(dispatchTransferSchema.safeParse(ok).success).toBe(true);
  });
  it('rejects from === to at path toProjectId', () => {
    const r = dispatchTransferSchema.safeParse({ ...ok, toProjectId: id(1) });
    expect(paths(r)).toContainEqual(['toProjectId']);
  });
  it('rejects a duplicate itemId at path lines', () => {
    const r = dispatchTransferSchema.safeParse({ ...ok, lines: [ok.lines[0], ok.lines[0]] });
    expect(paths(r)).toContainEqual(['lines']);
  });
  it('an id is one id in any letter case: read in lower case, and refused twice', () => {
    const a = 'aaaaaaaa-0000-4000-8000-00000000000a';
    const upper = a.toUpperCase();
    expect(dispatchTransferSchema.parse({ ...ok, fromProjectId: upper, lines: [{ itemId: upper, qty: '1' }] })).toMatchObject({ fromProjectId: a, lines: [{ itemId: a }] });
    expect(paths(dispatchTransferSchema.safeParse({ ...ok, lines: [{ itemId: a, qty: '1' }, { itemId: upper, qty: '1' }] }))).toEqual([['lines']]);
    expect(paths(dispatchTransferSchema.safeParse({ ...ok, fromProjectId: a, toProjectId: upper }))).toEqual([['toProjectId']]);
  });
  it('rejects zero lines and 101 lines', () => {
    expect(dispatchTransferSchema.safeParse({ ...ok, lines: [] }).success).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => ({ itemId: id(100 + i), qty: '1' }));
    expect(dispatchTransferSchema.safeParse({ ...ok, lines: many }).success).toBe(false);
  });
});

describe('receiveTransferSchema', () => {
  const withQty = (receivedQty: string) => ({
    occurredAt: '2026-01-01T00:00:00Z',
    lines: [{ lineId: id(5), receivedQty }],
  });
  it('accepts zero', () => {
    expect(receiveTransferSchema.safeParse(withQty('0')).success).toBe(true);
  });
  it('rejects negative and over-scale quantities', () => {
    expect(receiveTransferSchema.safeParse(withQty('-1')).success).toBe(false);
    expect(receiveTransferSchema.safeParse(withQty('1.0001')).success).toBe(false);
  });
  it('takes 100 distinct lines and refuses 101 at path lines, as dispatch does (audit-10 item 3)', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ lineId: id(100 + i), receivedQty: '1' }));
    const at = { occurredAt: '2026-01-01T00:00:00Z' };
    expect(receiveTransferSchema.safeParse({ ...at, lines: lines(100) }).success).toBe(true);
    const over = receiveTransferSchema.safeParse({ ...at, lines: lines(101) });
    expect(over.error?.issues.map((i) => [i.code, i.path])).toEqual([['too_big', ['lines']]]);
  });
});

describe('receiveRestSchema (D-239)', () => {
  const at = '2026-01-01T00:00:00Z';
  it('takes a quantity above zero per line, each line once', () => {
    expect(receiveRestSchema.safeParse({ occurredAt: at, lines: [{ lineId: id(5), qty: '0.5' }] }).success).toBe(true);
    for (const qty of ['0', '-1', '1.0001', '']) {
      expect(receiveRestSchema.safeParse({ occurredAt: at, lines: [{ lineId: id(5), qty }] }).success).toBe(false);
    }
    expect(receiveRestSchema.safeParse({ occurredAt: at, lines: [{ lineId: id(5), qty: '1', missingQty: '4' }] }).success).toBe(true);
    expect(receiveRestSchema.safeParse({ occurredAt: at, lines: [] }).success).toBe(false);
    const twice = receiveRestSchema.safeParse({ occurredAt: at, lines: [{ lineId: id(5), qty: '1' }, { lineId: id(5), qty: '1' }] });
    expect(paths(twice)).toContainEqual(['lines']);
  });
});

describe('createEditRequestSchema', () => {
  it('rejects CORRECT without a replacement', () => {
    const r = createEditRequestSchema.safeParse({
      kind: 'CORRECT',
      movementId: id(1),
      reason: 'wrong qty',
    });
    expect(r.success).toBe(false);
  });
  it('accepts VOID without a replacement', () => {
    expect(
      createEditRequestSchema.safeParse({ kind: 'VOID', movementId: id(1), reason: 'duplicate' })
        .success,
    ).toBe(true);
  });
  it('accepts ISSUE without a movementId, its proposed parsed as an issue (D-026)', () => {
    const r = createEditRequestSchema.safeParse({
      kind: 'ISSUE',
      reason: 'over plan',
      proposed: { ...base, block: ' Block A ' },
    });
    expect(r.success).toBe(true);
    if (r.success && r.data.kind === 'ISSUE') {
      expect(r.data.proposed.occurredAt).toBeInstanceOf(Date);
      expect(r.data.proposed.block).toBe('Block A');
    }
  });
  it('refuses ISSUE with an invalid proposed issue, at a proposed path', () => {
    const r = createEditRequestSchema.safeParse({
      kind: 'ISSUE',
      reason: 'over plan',
      proposed: { ...base, qty: '0' },
    });
    expect(r.success).toBe(false);
    expect(paths(r)).toContainEqual(['proposed', 'qty']);
  });
});
