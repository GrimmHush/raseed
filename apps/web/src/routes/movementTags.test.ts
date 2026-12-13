import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSessionData, settled } from '../offline/session';
import { movementTags } from './movementTags';

const lists = (over: Partial<Record<'BLOCK' | 'FLOOR' | 'ELEMENT', string[]>> = {}) => ({
  BLOCK: (over.BLOCK ?? []).map((value, i) => ({ id: `b${i}`, value })),
  FLOOR: (over.FLOOR ?? []).map((value, i) => ({ id: `f${i}`, value })),
  ELEMENT: (over.ELEMENT ?? []).map((value, i) => ({ id: `e${i}`, value })),
});

describe('movementTags', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('stores block, floor and element per user and project under raseed.tags.<userId>.<projectId>', () => {
    movementTags.write('u', 'p1', { block: 'Block A', floor: '3', element: 'Slab' });
    expect(JSON.parse(localStorage.getItem('raseed.tags.u.p1')!)).toEqual({ block: 'Block A', floor: '3', element: 'Slab' });
    expect(movementTags.read('u', 'p1')).toEqual({ block: 'Block A', floor: '3', element: 'Slab' });
    // Another user, or another project, reads nothing of it.
    expect(movementTags.read('u2', 'p1')).toEqual({});
    expect(movementTags.read('u', 'p2')).toEqual({});
  });

  it('leaves blank tags out, and a later write replaces the earlier one', () => {
    movementTags.write('u', 'p1', { block: 'Block A', floor: '3' });
    movementTags.write('u', 'p1', { block: 'Block B', floor: '  ' });
    expect(movementTags.read('u', 'p1')).toEqual({ block: 'Block B' });
  });

  it('drops a remembered tag the project list no longer holds, and returns a listed one in the list spelling', () => {
    movementTags.write('u', 'p1', { block: 'block a', floor: 'Roof', element: 'Slab' });
    const read = movementTags.read('u', 'p1', lists({ BLOCK: ['Block A', 'Block B'], FLOOR: ['1', '2'] }));
    // Block A is listed (matched as the server matches, ignoring case); Roof was delisted; ELEMENT has no list, so free text stays.
    expect(read).toEqual({ block: 'Block A', element: 'Slab' });
  });

  it('reads a missing, malformed or unreadable entry as none', () => {
    expect(movementTags.read('u', 'p1')).toEqual({});
    localStorage.setItem('raseed.tags.u.p1', '{not json');
    expect(movementTags.read('u', 'p1')).toEqual({});
    localStorage.setItem('raseed.tags.u.p1', JSON.stringify({ block: 7, floor: null, element: 'Slab' }));
    expect(movementTags.read('u', 'p1')).toEqual({ element: 'Slab' });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    expect(movementTags.read('u', 'p1')).toEqual({});
  });

  it('never throws when storage refuses the write', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(() => movementTags.write('u', 'p1', { block: 'Block A' })).not.toThrow();
  });

  it('a sign-out (clearSessionData) clears the stored tags', async () => {
    movementTags.write('u', 'p1', { block: 'Block A', floor: '3' });
    expect(movementTags.read('u', 'p1')).toEqual({ block: 'Block A', floor: '3' });
    await clearSessionData();
    await settled();
    expect(movementTags.read('u', 'p1')).toEqual({});
    expect(localStorage.getItem('raseed.tags.u.p1')).toBeNull();
  });
});
