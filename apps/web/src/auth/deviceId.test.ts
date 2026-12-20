import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { clientCommandId, stockBalanceQuerySchema } from '@raseed/shared';
import { getDeviceId, newId, resolveDeviceId } from './deviceId';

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

  it('the fallback id is an RFC v4 uuid, so every one passes the server (M25: zod 4 checks the version and variant)', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => real.getRandomValues(a) });
    const strictUuid = stockBalanceQuerySchema.shape.itemId;
    const ids = Array.from({ length: 200 }, () => newId());
    expect(ids.filter((id) => !strictUuid.safeParse(id).success)).toEqual([]);
    expect(ids.filter((id) => !clientCommandId.safeParse(id).success)).toEqual([]);
  });
});

describe('resolveDeviceId (B5: IndexedDB with a localStorage mirror)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());
  const stored = async () => (await db.session.get('deviceId'))?.value;

  it('creates one id and writes it to both stores', async () => {
    const id = await resolveDeviceId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await stored()).toBe(id);
    expect(localStorage.getItem('raseed.deviceId')).toBe(id);
    expect(await resolveDeviceId()).toBe(id);
  });

  it('restores localStorage from IndexedDB', async () => {
    await db.session.put({ key: 'deviceId', value: 'from-idb' });
    expect(await resolveDeviceId()).toBe('from-idb');
    expect(localStorage.getItem('raseed.deviceId')).toBe('from-idb');
  });

  it('restores IndexedDB from localStorage, keeping the id existing sessions are bound to', async () => {
    localStorage.setItem('raseed.deviceId', 'from-local');
    expect(await resolveDeviceId()).toBe('from-local');
    expect(await stored()).toBe('from-local');
  });

  it('prefers IndexedDB when the two disagree, and repairs the mirror', async () => {
    localStorage.setItem('raseed.deviceId', 'mirror');
    await db.session.put({ key: 'deviceId', value: 'primary' });
    expect(await resolveDeviceId()).toBe('primary');
    expect(localStorage.getItem('raseed.deviceId')).toBe('primary');
  });

  it('creates a new id when both copies are gone', async () => {
    const first = await resolveDeviceId();
    localStorage.clear();
    await db.session.delete('deviceId');
    const second = await resolveDeviceId();
    expect(second).not.toBe(first);
    expect(await stored()).toBe(second);
  });

  it('gives concurrent first calls one id, not one each', async () => {
    const [a, b] = await Promise.all([resolveDeviceId(), resolveDeviceId()]);
    expect(a).toBe(b);
    expect(await stored()).toBe(a);
    expect(localStorage.getItem('raseed.deviceId')).toBe(a);
  });

  it('falls back to localStorage when IndexedDB fails', async () => {
    vi.spyOn(db.session, 'get').mockRejectedValue(new Error('idb blocked'));
    localStorage.setItem('raseed.deviceId', 'only-local');
    expect(await resolveDeviceId()).toBe('only-local');
  });
});
