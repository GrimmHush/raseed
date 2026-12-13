import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recentItems } from '../components/recentItems';
import { clearLocalUserState } from './localUserState';
import { clearSessionData, settled } from './session';

const seed = () => {
  recentItems.push('u', 'p1', { id: 'i1', code: 'CEM-01', nameEn: 'Cement', nameAr: null, unit: 'bag' });
  recentItems.push('u2', 'p2', { id: 'i2', code: 'STL-02', nameEn: 'Steel', nameAr: null, unit: 'pc' });
  localStorage.setItem('raseed.tags.u.p1', JSON.stringify({ block: 'Block A' }));
  // The device's own settings are not the user's, and stay.
  localStorage.setItem('raseed.locale', 'ar');
  localStorage.setItem('raseed.deviceId', 'd1');
  localStorage.setItem('raseed.recently', 'not under the prefix');
};

describe('per-user local state', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('clearLocalUserState removes every raseed.recent. and raseed.tags. key, for every user, and nothing else', () => {
    seed();
    clearLocalUserState();
    expect(Object.keys(localStorage).sort()).toEqual(['raseed.deviceId', 'raseed.locale', 'raseed.recently']);
  });

  it('clearSessionData (sign-out, a replaced session, an inactive account) wipes it', async () => {
    seed();
    await clearSessionData();
    await settled();
    expect(recentItems.read('u', 'p1')).toEqual([]);
    expect(localStorage.getItem('raseed.tags.u.p1')).toBeNull();
    expect(localStorage.getItem('raseed.locale')).toBe('ar');
  });

  it('never throws when storage is unavailable', () => {
    seed();
    vi.spyOn(Storage.prototype, 'key').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    expect(() => clearLocalUserState()).not.toThrow();
  });
});
