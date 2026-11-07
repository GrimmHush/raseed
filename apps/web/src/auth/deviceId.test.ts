import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDeviceId } from './deviceId';

describe('getDeviceId', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('generates once and then returns the persisted id', () => {
    const first = getDeviceId();
    expect(first.length).toBeGreaterThan(8);
    expect(localStorage.getItem('raseed.deviceId')).toBe(first);
    expect(getDeviceId()).toBe(first);
  });

  it('reuses an id that is already stored', () => {
    localStorage.setItem('raseed.deviceId', 'existing-device');
    expect(getDeviceId()).toBe('existing-device');
  });

  it('falls back to one stable per-tab id when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const a = getDeviceId();
    // A fresh id per call would look like a new device on every login.
    expect(getDeviceId()).toBe(a);
    expect(a.length).toBeGreaterThan(8);
  });

  it('still works where crypto.randomUUID is missing (plain-http LAN origins)', () => {
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => a.fill(7) });
    expect(getDeviceId()).toMatch(/^[0-9a-f-]{36}$/);
  });
});
