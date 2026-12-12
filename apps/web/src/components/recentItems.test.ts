import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECENT_LIMIT, recentItems, type RecentItem } from './recentItems';

const recent = (n: number): RecentItem => ({ id: `i${n}`, code: `ITM-${n}`, nameEn: `Item ${n}`, nameAr: null, unit: 'bag' });
const ids = (list: RecentItem[]) => list.map((r) => r.id);

describe('recentItems', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('keeps the newest first and at most 8, dropping the oldest', () => {
    expect(RECENT_LIMIT).toBe(8);
    for (let n = 1; n <= 10; n += 1) recentItems.push('u', 'p1', recent(n));
    expect(ids(recentItems.read('u', 'p1'))).toEqual(['i10', 'i9', 'i8', 'i7', 'i6', 'i5', 'i4', 'i3']);
    // A longer list already in storage (an older build, a hand edit) is read capped as well.
    localStorage.setItem('raseed.recent.u.p2', JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(recent)));
    expect(recentItems.read('u', 'p2')).toHaveLength(8);
    // Capped in storage too, not only when read: the stored list never grows past 8.
    expect(ids(JSON.parse(localStorage.getItem('raseed.recent.u.p1')!) as RecentItem[])).toEqual(['i10', 'i9', 'i8', 'i7', 'i6', 'i5', 'i4', 'i3']);
  });

  it('lists an item once: picking it again moves it to the front', () => {
    [1, 2, 3].forEach((n) => recentItems.push('u', 'p1', recent(n)));
    recentItems.push('u', 'p1', { ...recent(1), nameEn: 'Renamed' });
    expect(ids(recentItems.read('u', 'p1'))).toEqual(['i1', 'i3', 'i2']);
    expect(recentItems.read('u', 'p1')[0]!.nameEn).toBe('Renamed');
  });

  it('keeps one list per user per project, under raseed.recent.<userId>.<projectId>', () => {
    recentItems.push('u', 'p1', recent(1));
    recentItems.push('u', 'p2', recent(2));
    recentItems.push('u2', 'p1', recent(3));
    expect(ids(recentItems.read('u', 'p1'))).toEqual(['i1']);
    expect(ids(recentItems.read('u', 'p2'))).toEqual(['i2']);
    expect(ids(recentItems.read('u2', 'p1'))).toEqual(['i3']);
    expect(JSON.parse(localStorage.getItem('raseed.recent.u.p1')!)).toEqual([recent(1)]);
    expect(Object.keys(localStorage).sort()).toEqual(['raseed.recent.u.p1', 'raseed.recent.u.p2', 'raseed.recent.u2.p1']);
  });

  it('stores only the listed fields, whatever the caller passes', () => {
    recentItems.push('u', 'p1', { ...recent(1), tracksExpiry: true } as RecentItem);
    expect(JSON.parse(localStorage.getItem('raseed.recent.u.p1')!)).toEqual([recent(1)]);
  });

  it('reads a corrupt or foreign value as none, skipping malformed entries', () => {
    localStorage.setItem('raseed.recent.u.p1', '{not json');
    expect(recentItems.read('u', 'p1')).toEqual([]);
    localStorage.setItem('raseed.recent.u.p1', JSON.stringify({ id: 'i1' }));
    expect(recentItems.read('u', 'p1')).toEqual([]);
    localStorage.setItem('raseed.recent.u.p1', JSON.stringify([recent(1), { id: 7 }, null]));
    expect(ids(recentItems.read('u', 'p1'))).toEqual(['i1']);
  });

  it('swallows storage errors on both read and write', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(() => recentItems.push('u', 'p1', recent(1))).not.toThrow();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    expect(recentItems.read('u', 'p1')).toEqual([]);
  });
});
