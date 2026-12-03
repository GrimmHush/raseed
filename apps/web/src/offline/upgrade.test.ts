import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';

/**
 * Review Focus 5: a schema version bump keeps the outbox. This opens a database the way the shipped
 * v1 declares it, writes rows, closes it, then reopens it under a test-only v2 that adds an index and
 * a table, and checks nothing was lost. It proves the mechanism a real version 2 would rely on.
 */
const V1 = {
  session: 'key',
  reference: 'key',
  outbox: 'id, userId, createdAt',
  issues: 'id, userId, createdAt',
};

describe('Dexie version upgrade', () => {
  it('keeps outbox and issues rows across a v1 to v2 bump', async () => {
    const name = `raseed-upgrade-${Math.random().toString(36).slice(2)}`;
    const v1 = new Dexie(name);
    v1.version(1).stores(V1);
    const command = { id: 'c1', type: 'ISSUE', payload: { qty: '2' }, createdAt: '2026-12-04T08:00:00.000Z', userId: 'u1', userName: 'Saif', deviceId: 'd1' };
    await v1.table('outbox').put(command);
    await v1.table('outbox').put({ ...command, id: 'c2', createdAt: '2026-12-04T09:00:00.000Z' });
    await v1.table('issues').put({ id: 'i1', command, userId: 'u1', code: 'INSUFFICIENT_STOCK', createdAt: '2026-12-04T10:00:00.000Z' });
    v1.close();

    const v2 = new Dexie(name);
    v2.version(1).stores(V1);
    v2.version(2).stores({ outbox: 'id, userId, createdAt, type', extra: 'key' });
    await v2.open();
    expect(v2.verno).toBe(2);
    expect(await v2.table('outbox').count()).toBe(2);
    expect(await v2.table('outbox').get('c1')).toEqual(command);
    expect(await v2.table('issues').get('i1')).toMatchObject({ id: 'i1', code: 'INSUFFICIENT_STOCK', command });
    // The new index is built over the old rows.
    expect(await v2.table('outbox').where('type').equals('ISSUE').count()).toBe(2);
    v2.close();
    await Dexie.delete(name);
  });
});
