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
      type: 'ISSUE', payload: { projectId: P, itemId: ITEM, qty: '1', occurredAt: '2026-12-10T08:00:00.000Z' },
      userId: 'u1', userName: 'Saif', deviceId: 'd1',
    }));
  }
  return rows;
}

/**
 * M8 Task 9/10, Review Focus 1: the server refuses the whole push of a user who must change a temporary
 * password (403 PASSWORD_CHANGE_REQUIRED) and writes nothing. That says nothing about the entries: they stay
 * queued, none is set aside as SYNC_STUCK, and a run after the change sends them.
 */
describe('sync pause while the password must change', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-10T09:00:00.000Z'));
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('keeps every entry queued, files no issue and sends the batch once', async () => {
    const rows = await queue(3);
    const fetch = stubApi({ '/sync/commands': reply(403, { code: 'PASSWORD_CHANGE_REQUIRED' }) });
    const e = createSyncEngine({
      userId: 'u1', sendCommands: (batch) => api.syncCommands(batch), refreshReference: vi.fn().mockResolvedValue(undefined),
      isOnline: () => true,
    });
    await expect(e.syncNow()).resolves.toBe('retry');
    expect((await listMine('u1')).map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(await listIssues('u1')).toEqual([]);
    // Not narrowed batch by batch down to one entry: the refusal is about the user, not the request.
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
    expect(e.stopped).toBe(false);
    expect(e.lastError).toEqual({ code: 'PASSWORD_CHANGE_REQUIRED', status: 403 });
    e.dispose();
  });

  it('never sets the head aside however many runs are refused, and sends it once the password is changed', async () => {
    await queue(1);
    let gated = true;
    stubApi({
      '/sync/commands': (init) => {
        if (gated) return reply(403, { code: 'PASSWORD_CHANGE_REQUIRED' });
        const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
        return reply(200, { results: commands.map((c) => ({ id: c.id, status: 'APPLIED', resultId: 'm' })) });
      },
    });
    const e = createSyncEngine({
      userId: 'u1', sendCommands: (batch) => api.syncCommands(batch), refreshReference: vi.fn().mockResolvedValue(undefined),
      isOnline: () => true,
    });
    for (let i = 0; i < 5; i += 1) await e.syncNow();
    expect(await listMine('u1')).toHaveLength(1);
    expect(await listIssues('u1')).toEqual([]);
    gated = false;
    await expect(e.syncNow()).resolves.toBe('synced');
    expect(await listMine('u1')).toEqual([]);
    e.dispose();
  });
});
