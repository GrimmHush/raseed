import { beforeEach, describe, expect, it } from 'vitest';
import { balanceIndexBuildCount, balanceQty, clearBalanceIndex } from './balanceIndex';
import { cachedBalance, type CachedReference } from './reference';
import { clearSessionData, settled } from './session';

const P1 = 'p1';
const P2 = 'p2';
const I1 = 'i1';

type Snapshot = Pick<CachedReference, 'userId' | 'asOf' | 'data'>;

function snapshot(balances: { projectId: string; itemId: string; qty: string }[], asOf = '2026-12-18T08:00:00.000Z', userId = 'u'): Snapshot {
  return { userId, asOf, data: { balances } as CachedReference['data'] };
}

describe('the cached balance index', () => {
  let before = 0;
  beforeEach(() => {
    clearBalanceIndex();
    before = balanceIndexBuildCount();
  });
  const built = () => balanceIndexBuildCount() - before;

  it('finds a balance by project and item', () => {
    const s = snapshot([{ projectId: P1, itemId: I1, qty: '5' }]);
    expect(balanceQty(s, P1, I1)).toBe('5');
  });

  it('keeps two projects apart for the same item', () => {
    const s = snapshot([{ projectId: P1, itemId: I1, qty: '5' }, { projectId: P2, itemId: I1, qty: '9' }]);
    expect(balanceQty(s, P1, I1)).toBe('5');
    expect(balanceQty(s, P2, I1)).toBe('9');
  });

  it('answers undefined for a missing key, and cachedBalance gives 0', () => {
    const s = snapshot([{ projectId: P1, itemId: I1, qty: '5' }]);
    expect(balanceQty(s, P2, I1)).toBeUndefined();
    expect(cachedBalance({ ...s, fetchedAt: 1 }, P2, I1)).toBe('0');
    expect(cachedBalance({ ...s, fetchedAt: 1 }, P1, I1)).toBe('5');
  });

  it('builds the index once per snapshot, even when the rows arrive as new objects', () => {
    const rows = () => [{ projectId: P1, itemId: I1, qty: '5' }];
    balanceQty(snapshot(rows()), P1, I1);
    balanceQty(snapshot(rows()), P1, I1);
    balanceQty(snapshot(rows()), P1, I1);
    expect(built()).toBe(1);
  });

  it('rebuilds for a new snapshot', () => {
    expect(balanceQty(snapshot([{ projectId: P1, itemId: I1, qty: '5' }], 'a'), P1, I1)).toBe('5');
    expect(balanceQty(snapshot([{ projectId: P1, itemId: I1, qty: '7' }], 'b'), P1, I1)).toBe('7');
    expect(built()).toBe(2);
  });

  it('rebuilds when the same user and asOf carry different balances', () => {
    expect(balanceQty(snapshot([{ projectId: P1, itemId: I1, qty: '5' }]), P1, I1)).toBe('5');
    expect(balanceQty(snapshot([{ projectId: P1, itemId: I1, qty: '6' }]), P1, I1)).toBe('6');
    expect(balanceQty(snapshot([]), P1, I1)).toBeUndefined();
  });

  it('rebuilds for another user with the same asOf and balances', () => {
    balanceQty(snapshot([{ projectId: P1, itemId: I1, qty: '5' }], 'a', 'u1'), P1, I1);
    balanceQty(snapshot([{ projectId: P1, itemId: I1, qty: '5' }], 'a', 'u2'), P1, I1);
    expect(built()).toBe(2);
  });

  it('clearBalanceIndex forgets the snapshot', () => {
    const s = snapshot([{ projectId: P1, itemId: I1, qty: '5' }]);
    balanceQty(s, P1, I1);
    clearBalanceIndex();
    balanceQty(s, P1, I1);
    expect(built()).toBe(2);
  });

  it('sign-out (clearSessionData) forgets the snapshot', async () => {
    const s = snapshot([{ projectId: P1, itemId: I1, qty: '5' }]);
    balanceQty(s, P1, I1);
    await clearSessionData();
    await settled();
    balanceQty(s, P1, I1);
    expect(built()).toBe(2);
  });
});
