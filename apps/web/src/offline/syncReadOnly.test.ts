import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../api/client';
import { createApi } from '../api/queries';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { enqueueCommand, listIssues, listMine } from './outbox';
import { createSyncEngine } from './sync';

const P = '11111111-1111-4111-8111-111111111111';
const ITEM = '22222222-2222-4222-8222-222222222222';
const api = createApi((path, init) => apiFetch(path, init, 'tok'));

async function queue(n: number) {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    rows.push(await enqueueCommand({
      type: 'ISSUE', payload: { projectId: P, itemId: ITEM, qty: '1', occurredAt: '2026-12-04T08:00:00.000Z' },
      userId: 'u1', userName: 'Saif', deviceId: 'd1',
    }));
  }
  return rows;
}

const ro = (id: string) => ({ id, status: 'REJECTED', code: 'SUBSCRIPTION_READ_ONLY', details: { status: 'READ_ONLY' } });

describe('sync pause on a read-only subscription (D-049, D-054)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-04T09:00:00.000Z'));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('keeps a SUBSCRIPTION_READ_ONLY command queued, files no issue, stops the run and asks for the /me refetch', async () => {
    const [a, b, c] = await queue(3);
    const onReadOnly = vi.fn();
    const fetch = stubApi({
      '/sync/commands': reply(200, { results: [{ id: a!.id, status: 'APPLIED', resultId: 'm' }, ro(b!.id), ro(c!.id)] }),
    });
    const e = createSyncEngine({
      userId: 'u1', sendCommands: (batch) => api.syncCommands(batch), refreshReference: vi.fn().mockResolvedValue(undefined),
      isOnline: () => true, onReadOnly,
    });
    await expect(e.syncNow()).resolves.toBe('retry');
    expect((await listMine('u1')).map((r) => r.id)).toEqual([b!.id, c!.id]);
    expect(await listIssues('u1')).toEqual([]);
    expect(onReadOnly).toHaveBeenCalledTimes(1);
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
    e.dispose();
  });

  it('does not count a paused head towards SYNC_STUCK, and a later run sends it again', async () => {
    const [a] = await queue(1);
    let paused = true;
    stubApi({
      '/sync/commands': (init) => {
        const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
        return reply(200, { results: commands.map((c) => (paused ? ro(c.id) : { id: c.id, status: 'APPLIED', resultId: 'm' })) });
      },
    });
    const e = createSyncEngine({
      userId: 'u1', sendCommands: (batch) => api.syncCommands(batch), refreshReference: vi.fn().mockResolvedValue(undefined),
      isOnline: () => true,
    });
    for (let i = 0; i < 5; i += 1) await e.syncNow();
    expect(await listMine('u1')).toHaveLength(1);
    expect(await listIssues('u1')).toEqual([]);
    paused = false;
    await expect(e.syncNow()).resolves.toBe('synced');
    expect(await listMine('u1')).toEqual([]);
    expect(a).toBeTruthy();
    e.dispose();
  });
});
