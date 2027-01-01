import { SYNC_BATCH_MAX, type SyncReference } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../api/client';
import { createApi } from '../api/queries';
import { bodyOf, callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { db } from './db';
import {
  earlyBalanceCheck, enqueueCommand, enqueueReplacingIssue, hasPending, IssueGoneError, listIssues, listMine, outboxCounts, retryIssue,
} from './outbox';
import { isReferenceStale, readGeneration, readReference, refreshReference } from './reference';
import { clearSessionData, saveSnapshot, settled } from './session';
import { createSyncEngine, SYNC_BATCH_BYTES, withSyncLock, type SyncEngineDeps } from './sync';

const P = '11111111-1111-4111-8111-111111111111';
const ITEM = '22222222-2222-4222-8222-222222222222';
const DEVICE = 'device-1';
const U = { id: 'u1', name: 'Saif' };
const OTHER = { id: 'u2', name: 'Ali' };

const api = createApi((path, init) => apiFetch(path, init, 'tok'));

/** fake-indexeddb settles on setImmediate, which stays real: poll it until `check` holds. */
async function until(check: () => boolean | Promise<boolean>, rounds = 500) {
  for (let i = 0; i < rounds; i += 1) {
    if (await check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('until: condition never held');
}

function issuePayload(qty = '1', occurredAt = '2026-12-04T08:00:00.000Z') {
  return { projectId: P, itemId: ITEM, qty, occurredAt };
}

async function queue(n: number, user = U, type = 'ISSUE', qty = '1') {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    rows.push(await enqueueCommand({ type, payload: issuePayload(qty), userId: user.id, userName: user.name, deviceId: DEVICE }));
  }
  return rows;
}

function engine(overrides: Partial<SyncEngineDeps> = {}) {
  return createSyncEngine({
    userId: U.id,
    sendCommands: (batch) => api.syncCommands(batch),
    refreshReference: vi.fn().mockResolvedValue(undefined),
    isOnline: () => true,
    ...overrides,
  });
}

/** Answers every sent command APPLIED. */
const applyAll = (init: RequestInit) => {
  const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
  return reply(200, { results: commands.map((c) => ({ id: c.id, status: 'APPLIED', resultId: 'm' })) });
};

function reference(overrides: Partial<SyncReference> = {}, asOf = new Date().toISOString()): SyncReference {
  return {
    asOf,
    writable: true,
    company: { name: 'X', timezone: 'Asia/Riyadh', currency: 'KES', backdateLimitDays: 3, hiddenIssueFields: [] },
    projects: [],
    projectLists: {},
    items: [],
    customFields: [],
    balances: [{ projectId: P, itemId: ITEM, qty: '6' }],
    returnableIssues: [],
    incomingTransfers: [],
    ...overrides,
  };
}

async function signedInSnapshot(user = U) {
  await saveSnapshot(
    { accessToken: 'tok', user: { id: user.id, name: user.name, role: 'STOREKEEPER', locale: 'en', homeProjectId: P }, company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Asia/Riyadh' } },
    DEVICE,
  );
  await settled();
}

describe('outbox and sync engine (D-046)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-04T09:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends one batch in createdAt order; APPLIED and DUPLICATE leave, REJECTED becomes an issue', async () => {
    const [a, b, c] = await queue(3);
    const fetch = stubApi({
      '/sync/commands': reply(200, {
        results: [
          { id: a!.id, status: 'APPLIED', resultId: 'm1' },
          { id: b!.id, status: 'DUPLICATE', resultId: 'm2' },
          { id: c!.id, status: 'REJECTED', code: 'INSUFFICIENT_STOCK', details: { available: '2', requested: '1' } },
        ],
      }),
    });

    await expect(engine().syncNow()).resolves.toBe('synced');

    const calls = callsTo(fetch, '/sync/commands');
    expect(calls).toHaveLength(1);
    const sent = bodyOf(calls[0]).commands as Record<string, unknown>[];
    expect(sent.map((s) => s.id)).toEqual([a!.id, b!.id, c!.id]);
    // The wire shape only: no userId or userName leaves the phone.
    expect(Object.keys(sent[0]!).sort()).toEqual(['createdAt', 'deviceId', 'id', 'payload', 'type']);
    expect(await listMine(U.id)).toEqual([]);
    const issues = await listIssues(U.id);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ id: c!.id, code: 'INSUFFICIENT_STOCK', details: { available: '2', requested: '1' }, command: c });
  });

  it('keeps every entry and backs off 30 s when the network throws', async () => {
    await queue(3);
    const fetch = vi.fn().mockRejectedValue(new TypeError('offline'));
    vi.stubGlobal('fetch', fetch);
    const e = engine();

    await expect(e.syncNow()).resolves.toBe('retry');
    expect(await listMine(U.id)).toHaveLength(3);
    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    // A pending backoff decides when the next automatic try is.
    await expect(e.trigger()).resolves.toBe('retry');
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => fetch.mock.calls.length === 2);
    // Then 60 s.
    await until(async () => !e.syncing);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await until(() => fetch.mock.calls.length === 3);
    expect(await listMine(U.id)).toHaveLength(3);
    e.dispose();
  });

  it('keeps every entry on a 500', async () => {
    await queue(3);
    stubApi({ '/sync/commands': reply(500, { code: 'INTERNAL' }) });
    await expect(engine().syncNow()).resolves.toBe('retry');
    expect(await listMine(U.id)).toHaveLength(3);
    expect(await listIssues(U.id)).toEqual([]);
  });

  it('stops and keeps everything on a 401 SESSION_REPLACED', async () => {
    await queue(3);
    const fetch = stubApi({ '/sync/commands': reply(401, { code: 'SESSION_REPLACED' }) });
    const e = engine();
    e.start();
    await until(() => callsTo(fetch, '/sync/commands').length === 1);
    await until(() => e.stopped);
    expect(await listMine(U.id)).toHaveLength(3);
    expect(await listIssues(U.id)).toEqual([]);

    await vi.advanceTimersByTimeAsync(20 * 60_000);
    await expect(e.syncNow()).resolves.toBe('stopped');
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
    e.dispose();
  });

  it('never sends another user’s entries and counts them as waiting for that user, by the name on the commands', async () => {
    await queue(2, OTHER);
    const [mine] = await queue(1);
    const fetch = stubApi({ '/sync/commands': applyAll });

    await engine().syncNow();

    const sent = bodyOf(callsTo(fetch, '/sync/commands')[0]).commands as { id: string }[];
    expect(sent.map((s) => s.id)).toEqual([mine!.id]);
    // No snapshot of Ali exists on this phone: the name is the commands'.
    expect(await outboxCounts(U.id)).toEqual({ pending: 0, issues: 0, waitingFor: [{ userId: OTHER.id, userName: 'Ali', count: 2 }] });
    expect(await hasPending(OTHER.id)).toBe(true);
  });

  it('syncs on the online event', async () => {
    await queue(1);
    const fetch = stubApi({ '/sync/commands': applyAll });
    let online = false;
    const e = engine({ isOnline: () => online });
    e.start();
    await until(async () => true);
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(0);

    online = true;
    window.dispatchEvent(new Event('online'));
    await until(() => callsTo(fetch, '/sync/commands').length === 1);
    await until(async () => !(await hasPending(U.id)));
    e.dispose();
  });

  it('sends 120 entries as 50 + 50 + 20, in order', async () => {
    const rows = await queue(120);
    const fetch = stubApi({ '/sync/commands': applyAll });

    await expect(engine().syncNow()).resolves.toBe('synced');

    const batches = callsTo(fetch, '/sync/commands').map((c) => (bodyOf(c).commands as { id: string }[]).map((x) => x.id));
    expect(batches.map((b) => b.length)).toEqual([SYNC_BATCH_MAX, SYNC_BATCH_MAX, 20]);
    expect(batches.flat()).toEqual(rows.map((r) => r.id));
    expect(await hasPending(U.id)).toBe(false);
  });

  it('stops at a batch the server cut short, keeping the unanswered entries and every later batch', async () => {
    const rows = await queue(60);
    const fetch = stubApi({
      '/sync/commands': (init) => {
        const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
        return reply(200, { results: commands.slice(0, 10).map((c) => ({ id: c.id, status: 'APPLIED' })) });
      },
    });

    await expect(engine().syncNow()).resolves.toBe('retry');

    expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
    expect((await listMine(U.id)).map((r) => r.id)).toEqual(rows.slice(10).map((r) => r.id));
  });

  it('refreshes the reference after a sync that applied something, and not after one that applied nothing', async () => {
    const [only] = await queue(1);
    stubApi({ '/sync/commands': reply(200, { results: [{ id: only!.id, status: 'REJECTED', code: 'FORBIDDEN' }] }) });
    const refresh = vi.fn().mockResolvedValue(undefined);
    await engine({ refreshReference: refresh }).syncNow();
    expect(refresh).not.toHaveBeenCalled();

    await queue(1);
    stubApi({ '/sync/commands': applyAll });
    await engine({ refreshReference: refresh }).syncNow();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('sends nothing more once disposed mid-run: later batches stay queued for their own user', async () => {
    const rows = await queue(60);
    const held = deferred<Reply>();
    const fetch = stubApi({ '/sync/commands': () => held.promise });
    const e = engine();
    const run = e.syncNow();
    await until(() => callsTo(fetch, '/sync/commands').length === 1);

    e.dispose();
    const first = (bodyOf(callsTo(fetch, '/sync/commands')[0]).commands as { id: string }[]).map((c) => ({ id: c.id, status: 'APPLIED' }));
    held.resolve(reply(200, { results: first }));
    await run;

    expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
    // The answered batch is still filed: those entries were sent with their own user's session.
    expect((await listMine(U.id)).map((r) => r.id)).toEqual(rows.slice(SYNC_BATCH_MAX).map((r) => r.id));
  });

  it('sends a queued entry under the id of the direct POST that lost its answer; DUPLICATE removes it (Review Focus 1)', async () => {
    const id = '66666666-6666-4666-8666-666666666666';
    await enqueueCommand({ id, type: 'ISSUE', payload: issuePayload(), userId: U.id, userName: U.name, deviceId: DEVICE });
    const fetch = stubApi({ '/sync/commands': reply(200, { results: [{ id, status: 'DUPLICATE', resultId: 'm1' }] }) });

    await expect(engine().syncNow()).resolves.toBe('synced');

    expect((bodyOf(callsTo(fetch, '/sync/commands')[0]).commands as { id: string }[]).map((c) => c.id)).toEqual([id]);
    expect(await hasPending(U.id)).toBe(false);
    expect(await listIssues(U.id)).toEqual([]);
  });

  it('keeps a validation refusal’s field errors on the issue', async () => {
    const [c] = await queue(1);
    const fields = [{ path: 'occurredAt', code: 'IN_FUTURE' }];
    stubApi({ '/sync/commands': reply(200, { results: [{ id: c!.id, status: 'REJECTED', code: 'VALIDATION_FAILED', fields }] }) });
    await engine().syncNow();
    expect((await listIssues(U.id))[0]).toMatchObject({ code: 'VALIDATION_FAILED', fields });
  });

  it('files a refused custom field as an issue with its reason, and the entries around it leave (D-245)', async () => {
    const [a, b, c] = await queue(3);
    const details = { fields: [{ key: 'gate', reason: 'REQUIRED' }] };
    stubApi({ '/sync/commands': reply(200, { results: [
      { id: a!.id, status: 'APPLIED', resultId: 'm1' },
      { id: b!.id, status: 'REJECTED', code: 'CUSTOM_FIELD_INVALID', details },
      { id: c!.id, status: 'APPLIED', resultId: 'm2' },
    ] }) });
    await expect(engine().syncNow()).resolves.toBe('synced');
    expect(await listMine(U.id)).toEqual([]);
    expect(await listIssues(U.id)).toEqual([expect.objectContaining({ id: b!.id, code: 'CUSTOM_FIELD_INVALID', details })]);
  });

  it('one answer it cannot read never holds the queue: a refusal loses only its explanation, and a later batch still goes (D-245)', async () => {
    const rows = await queue(60);
    const fetch = stubApi({ '/sync/commands': (init) => {
      const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
      return reply(200, { results: commands.map((command) => (command.id === rows[1]!.id
        ? { id: command.id, status: 'REJECTED', code: 'CUSTOM_FIELD_INVALID', fields: [{ key: 'gate', reason: 'REQUIRED' }] }
        : { id: command.id, status: 'APPLIED', resultId: 'm' })) });
    } });
    await expect(engine().syncNow()).resolves.toBe('synced');
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(2);
    expect(await listMine(U.id)).toEqual([]);
    expect(await listIssues(U.id)).toEqual([expect.objectContaining({ id: rows[1]!.id, code: 'CUSTOM_FIELD_INVALID' })]);
  });

  it('an answer with no status leaves only its own entry queued, and the third run in a row sets it aside (D-245)', async () => {
    const [a, b] = await queue(2);
    stubApi({ '/sync/commands': reply(200, { results: [{ id: a!.id }, { id: b!.id, status: 'APPLIED', resultId: 'm' }] }) });
    const e = engine();
    await expect(e.syncNow()).resolves.toBe('retry');
    expect((await listMine(U.id)).map((r) => r.id)).toEqual([a!.id]);
    await e.syncNow();
    await expect(e.syncNow()).resolves.toBe('synced');
    expect(await listIssues(U.id)).toEqual([expect.objectContaining({ id: a!.id, code: 'SYNC_STUCK' })]);
    e.dispose();
  });

  it('gives up a sync request after 60 s as a network failure, keeping everything', async () => {
    await queue(2);
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    vi.stubGlobal('fetch', fetch);
    const e = engine();
    const run = e.syncNow();
    await until(() => fetch.mock.calls.length === 1);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(e.syncing).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await expect(run).resolves.toBe('retry');
    expect(e.lastError).toEqual({ code: 'NETWORK', status: 0 });
    expect(await listMine(U.id)).toHaveLength(2);
    e.dispose();
  });

  it('backs off, without an unhandled rejection, when filing the answers fails', async () => {
    const [c] = await queue(1);
    stubApi({ '/sync/commands': reply(200, { results: [{ id: c!.id, status: 'APPLIED' }] }) });
    vi.spyOn(db, 'transaction').mockImplementationOnce((() => Promise.reject(new Error('QuotaExceededError'))) as never);
    const e = engine();
    await expect(e.syncNow()).resolves.toBe('retry');
    expect(e.lastError).toEqual({ code: 'INTERNAL', status: 0 });
    expect(await listMine(U.id)).toHaveLength(1);
    e.dispose();
    vi.restoreAllMocks();
  });

  it('reports a transient whole-request 4xx (429) as the last error and keeps everything', async () => {
    await queue(1);
    stubApi({ '/sync/commands': reply(429, { code: 'RATE_LIMITED' }) });
    const e = engine();
    await expect(e.syncNow()).resolves.toBe('retry');
    expect(e.lastError).toEqual({ code: 'RATE_LIMITED', status: 429 });
    expect(await listIssues(U.id)).toEqual([]);
    expect(e.stopped).toBe(false);
    expect(await listMine(U.id)).toHaveLength(1);
    // A run that gets every answer clears it.
    stubApi({ '/sync/commands': applyAll });
    await e.syncNow();
    expect(e.lastError).toBeNull();
    e.dispose();
  });

  describe('a head command the server will not take never wedges the queue (final wave I-1, Ruling F-1)', () => {
    const big = (chars: number, ch = 'x') => ({ ...issuePayload(), note: ch.repeat(chars) });
    const sentIds = (fetch: ReturnType<typeof stubApi>) => callsTo(fetch, '/sync/commands').map((c) => (bodyOf(c).commands as { id: string }[]).map((x) => x.id));

    it('splits batches by UTF-8 size as well as count: three 600 KB Arabic entries go one per request', async () => {
      const rows = [];
      for (let i = 0; i < 3; i += 1) {
        // 300,000 characters, 600,000 bytes: by string length two would fit under 1 MB, by bytes only one.
        rows.push(await enqueueCommand({ type: 'ISSUE', payload: big(300_000, 'ع'), userId: U.id, userName: U.name, deviceId: DEVICE }));
      }
      const fetch = stubApi({ '/sync/commands': applyAll });
      await expect(engine().syncNow()).resolves.toBe('synced');
      expect(sentIds(fetch)).toEqual(rows.map((r) => [r.id]));
      expect(SYNC_BATCH_BYTES).toBeLessThanOrEqual(1_000_000);
    });

    it('halves the batch on a 413, down to one, and sends everything in order', async () => {
      const rows = await queue(4);
      const fetch = stubApi({
        '/sync/commands': (init) => ((JSON.parse(init.body as string) as { commands: unknown[] }).commands.length > 1
          ? reply(413, { code: 'REQUEST_TOO_LARGE' })
          : applyAll(init)),
      });
      await expect(engine().syncNow()).resolves.toBe('synced');
      expect(sentIds(fetch).map((b) => b.length)).toEqual([4, 2, 1, 1, 1, 1]);
      expect(sentIds(fetch).slice(2).flat()).toEqual(rows.map((r) => r.id));
      expect(await listIssues(U.id)).toEqual([]);
    });

    it('a single command refused at request level (413) becomes a SYNC_STUCK issue, whole, and the entries behind it sync', async () => {
      const [huge] = [await enqueueCommand({ type: 'ISSUE', payload: big(10), userId: U.id, userName: U.name, deviceId: DEVICE })];
      const [after] = await queue(1);
      stubApi({
        '/sync/commands': (init) => ((JSON.parse(init.body as string) as { commands: { id: string }[] }).commands.some((c) => c.id === huge!.id)
          ? reply(413, { code: 'REQUEST_TOO_LARGE' })
          : applyAll(init)),
      });
      const e = engine();
      await expect(e.syncNow()).resolves.toBe('synced');
      expect(await listMine(U.id)).toEqual([]);
      const issues = await listIssues(U.id);
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        id: huge!.id, userId: U.id, code: 'SYNC_STUCK', command: huge, details: { lastError: { code: 'REQUEST_TOO_LARGE', status: 413 } },
      });
      expect(after).toBeDefined();
      expect(e.lastError).toBeNull();
      // Never dropped: Retry queues it again.
      expect(await retryIssue(huge!.id, DEVICE, U.id)).toMatchObject({ payload: huge!.payload });
      e.dispose();
    });

    it('a malformed envelope (422 for the whole batch) narrows until the offender is alone, then sets only it aside', async () => {
      const [a] = await queue(1);
      const bad = await enqueueCommand({ type: 'ISSUE', payload: issuePayload(), userId: U.id, userName: U.name, deviceId: DEVICE });
      const [c] = await queue(1);
      const fetch = stubApi({
        '/sync/commands': (init) => ((JSON.parse(init.body as string) as { commands: { id: string }[] }).commands.some((x) => x.id === bad.id)
          ? reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'commands.0.deviceId', code: 'too_big' }] } })
          : applyAll(init)),
      });
      await expect(engine().syncNow()).resolves.toBe('synced');
      expect(sentIds(fetch)).toEqual([[a!.id, bad.id, c!.id], [a!.id], [bad.id], [c!.id]]);
      expect(await listIssues(U.id)).toEqual([expect.objectContaining({ id: bad.id, code: 'SYNC_STUCK', details: { lastError: { code: 'VALIDATION_FAILED', status: 422 } } })]);
    });

    // M15 (C9, D-127): the API's request id travels with the failure, so the sync issues screen can quote it.
    it('keeps the request id of the failure on the last error and on the set-aside entry', async () => {
      const RID = '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f70';
      const [one] = await queue(1);
      stubApi({ '/sync/commands': reply(422, { code: 'VALIDATION_FAILED', requestId: RID }) });
      const e = engine();
      await e.syncNow();
      expect(await listIssues(U.id)).toEqual([
        expect.objectContaining({ id: one!.id, code: 'SYNC_STUCK', details: { lastError: { code: 'VALIDATION_FAILED', status: 422, requestId: RID } } }),
      ]);
      await queue(1);
      stubApi({ '/sync/commands': reply(500, { code: 'INTERNAL', requestId: RID }) });
      await expect(e.syncNow()).resolves.toBe('retry');
      expect(e.lastError).toEqual({ code: 'INTERNAL', status: 500, requestId: RID });
      e.dispose();
    });

    it('a 429 or 408 is transient: a single command stays queued', async () => {
      await queue(1);
      stubApi({ '/sync/commands': reply(408, { code: 'INTERNAL' }) });
      const e = engine();
      await expect(e.syncNow()).resolves.toBe('retry');
      expect(await listMine(U.id)).toHaveLength(1);
      expect(await listIssues(U.id)).toEqual([]);
      e.dispose();
    });

    // M14-i (D-111): the API's per-user `sync` bucket answers 429 RATE_LIMITED. That refuses the request, not the
    // entries: nothing is narrowed, set aside or skipped, and the next run sends the rest in order.
    it('a 429 RATE_LIMITED mid-queue keeps every unsent entry queued, whole and in order, with no narrowing', async () => {
      const rows = await queue(120);
      let calls = 0;
      const fetch = stubApi({ '/sync/commands': (init: RequestInit) => (++calls === 1 ? applyAll(init) : reply(429, { code: 'RATE_LIMITED' })) });
      const e = engine();
      await expect(e.syncNow()).resolves.toBe('retry');
      expect(e.lastError).toEqual({ code: 'RATE_LIMITED', status: 429 });
      // The first batch went through; the refused one was sent once, at full size, and nothing after it.
      expect(sentIds(fetch).map((b) => b.length)).toEqual([SYNC_BATCH_MAX, SYNC_BATCH_MAX]);
      expect(await listIssues(U.id)).toEqual([]);
      const left = await listMine(U.id);
      expect(left.map((r) => r.id)).toEqual(rows.slice(SYNC_BATCH_MAX).map((r) => r.id));
      // Once the limit lifts, the rest goes in order.
      const after = stubApi({ '/sync/commands': applyAll });
      await expect(e.syncNow()).resolves.toBe('synced');
      expect(sentIds(after).flat()).toEqual(rows.slice(SYNC_BATCH_MAX).map((r) => r.id));
      expect(await listMine(U.id)).toEqual([]);
      e.dispose();
    });

    it('three runs in a row stopped at the same head command set it aside; network failures between them do not count', async () => {
      const [head, ...rest] = await queue(3);
      let network = false;
      const fetch = vi.fn(async (_url: string, init: RequestInit) => {
        if (network) throw new TypeError('offline');
        const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
        // The server stops the batch on an unexpected error at the head: no result for anything.
        return commands[0]!.id === head!.id ? reply(200, { results: [] }) : applyAll(init);
      });
      vi.stubGlobal('fetch', fetch);
      const e = engine();

      await expect(e.syncNow()).resolves.toBe('retry');
      await expect(e.syncNow()).resolves.toBe('retry');
      network = true;
      await expect(e.syncNow()).resolves.toBe('retry');
      network = false;
      expect(await listMine(U.id)).toHaveLength(3);
      expect(await listIssues(U.id)).toEqual([]);

      await expect(e.syncNow()).resolves.toBe('synced');
      expect(await listMine(U.id)).toEqual([]);
      const issues = await listIssues(U.id);
      expect(issues).toEqual([expect.objectContaining({ id: head!.id, code: 'SYNC_STUCK', command: head, details: { lastError: { code: 'INTERNAL', status: 200 } } })]);
      expect(rest).toHaveLength(2);
      e.dispose();
    });

    it('a result status this build does not know leaves that command queued (forward compatibility, M-3), and nothing behind it skips ahead', async () => {
      const [a, b] = await queue(2);
      const fetch = stubApi({ '/sync/commands': reply(200, { results: [{ id: a!.id, status: 'DEFERRED' }, { id: b!.id, status: 'APPLIED' }] }) });
      const e = engine();
      await expect(e.syncNow()).resolves.toBe('retry');
      // b was answered and leaves; a waits for a later run.
      expect((await listMine(U.id)).map((r) => r.id)).toEqual([a!.id]);
      expect(await listIssues(U.id)).toEqual([]);
      expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
      // Deliberate: an answer this build cannot read counts as no answer, so the third run in a row sets it aside.
      await expect(e.syncNow()).resolves.toBe('retry');
      await expect(e.syncNow()).resolves.toBe('synced');
      expect(await listMine(U.id)).toEqual([]);
      expect(await listIssues(U.id)).toEqual([expect.objectContaining({ id: a!.id, code: 'SYNC_STUCK' })]);
      e.dispose();
    });
  });

  it('keeps createdAt strictly increasing under a frozen clock', async () => {
    const rows = await queue(3);
    expect(new Set(rows.map((r) => r.createdAt)).size).toBe(3);
    expect((await listMine(U.id)).map((r) => r.id)).toEqual(rows.map((r) => r.id));
  });

  it('retries an issue as the same content under a new id, keeping occurredAt', async () => {
    const [c] = await queue(1);
    stubApi({ '/sync/commands': reply(200, { results: [{ id: c!.id, status: 'REJECTED', code: 'INSUFFICIENT_STOCK' }] }) });
    await engine().syncNow();

    const again = await retryIssue(c!.id, 'device-2', U.id);
    expect(again).toMatchObject({ type: 'ISSUE', payload: c!.payload, userId: U.id, userName: 'Saif', deviceId: 'device-2' });
    expect(again!.id).not.toBe(c!.id);
    expect(await listIssues(U.id)).toEqual([]);
    expect((await listMine(U.id)).map((r) => r.id)).toEqual([again!.id]);
  });

  it('retrying a SYNC_STUCK issue keeps the original command id, so a POST that did land answers DUPLICATE (F-8)', async () => {
    const [c] = await queue(1);
    await db.outbox.delete(c!.id);
    await db.issues.put({
      id: c!.id, userId: U.id, code: 'SYNC_STUCK', command: c!, details: { lastError: { code: 'INTERNAL', status: 200 } }, createdAt: new Date().toISOString(),
    });

    const again = await retryIssue(c!.id, 'device-2', U.id);
    expect(again).toMatchObject({ id: c!.id, type: 'ISSUE', payload: c!.payload, deviceId: 'device-2' });
    expect(await listIssues(U.id)).toEqual([]);
    expect((await listMine(U.id)).map((r) => r.id)).toEqual([c!.id]);
  });

  it('Edit and retry replaces the issue in one transaction; an issue already gone, or another user’s, queues nothing (Task 7)', async () => {
    const [c] = await queue(1);
    stubApi({ '/sync/commands': reply(200, { results: [{ id: c!.id, status: 'REJECTED', code: 'INSUFFICIENT_STOCK' }] }) });
    await engine().syncNow();
    const edited = { type: 'ISSUE', payload: { ...(c!.payload as object), qty: '1' }, userName: 'Saif', deviceId: 'device-2' };

    // Another user cannot replace it, nor retry it.
    await expect(enqueueReplacingIssue(c!.id, { ...edited, userId: 'someone-else' })).rejects.toBeInstanceOf(IssueGoneError);
    expect(await retryIssue(c!.id, 'device-2', 'someone-else')).toBeNull();
    expect(await listIssues(U.id)).toHaveLength(1);

    const row = await enqueueReplacingIssue(c!.id, { ...edited, userId: U.id });
    expect(row.id).not.toBe(c!.id);
    expect(await listIssues(U.id)).toEqual([]);
    expect((await listMine(U.id)).map((r) => r.id)).toEqual([row.id]);

    // A second tab's Retry or Edit and retry of the same issue finds it gone: nothing doubles.
    await expect(enqueueReplacingIssue(c!.id, { ...edited, userId: U.id })).rejects.toBeInstanceOf(IssueGoneError);
    expect(await retryIssue(c!.id, 'device-2', U.id)).toBeNull();
    expect(await listMine(U.id)).toHaveLength(1);
  });

  it('hasPending answers true when the store cannot be read, so a submit queues rather than jumping the queue (fix round 1)', async () => {
    expect(await hasPending(U.id)).toBe(false);
    const broken = vi.spyOn(db.outbox, 'where').mockImplementation(() => { throw new Error('storage gone'); });
    try {
      expect(await hasPending(U.id)).toBe(true);
    } finally {
      broken.mockRestore();
    }
  });

  describe('one runner across tabs (B1)', () => {
    it('uses navigator.locks when the browser has it', async () => {
      const request = vi.fn((_name: string, work: () => Promise<unknown>) => work());
      vi.stubGlobal('navigator', { ...navigator, onLine: true, locks: { request } });
      await expect(withSyncLock(async () => 'ran')).resolves.toBe('ran');
      expect(request).toHaveBeenCalledWith('raseed-sync', expect.any(Function));
    });

    it('falls back to a localStorage lease, and leaves a live lease of another tab alone', async () => {
      localStorage.setItem('raseed.syncLease', JSON.stringify({ owner: 'other-tab', until: Date.now() + 60_000 }));
      const work = vi.fn(async () => 'ran');
      expect(await withSyncLock(work)).not.toBe('ran');
      expect(work).not.toHaveBeenCalled();

      // An expired lease is taken, and released afterwards.
      vi.setSystemTime(Date.now() + 61_000);
      await expect(withSyncLock(work)).resolves.toBe('ran');
      expect(localStorage.getItem('raseed.syncLease')).toBeNull();
    });
  });

  describe('the early balance check (B8)', () => {
    async function cache(asOf: string, extra: Partial<SyncReference> = {}) {
      await signedInSnapshot();
      await refreshReference(async () => reference(extra, asOf), U.id);
    }

    it('refuses issue 5 when cached available is 6 with an issue of 3 queued', async () => {
      await cache(new Date().toISOString());
      await queue(1, U, 'ISSUE', '3');
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '5' })).resolves.toMatchObject({
        status: 'block', reason: 'INSUFFICIENT', cached: '6', queuedOut: '3', queuedIn: '0', available: '3', requested: '5',
      });
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '3' })).resolves.toMatchObject({ status: 'ok' });
    });

    it('warns instead of refusing when the cache is more than an hour old', async () => {
      await cache(new Date().toISOString());
      await queue(1, U, 'ISSUE', '3');
      vi.setSystemTime(Date.now() + 61 * 60_000);
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '5' })).resolves.toMatchObject({
        status: 'warn', reason: 'STALE', available: '3',
      });
    });

    it('measures age by the device clock from when it was fetched, not by the server asOf (T4-a)', async () => {
      // A phone 3 h ahead: the server's asOf looks 3 h old, but the cache was fetched just now.
      await cache(new Date(Date.now() - 3 * 60 * 60_000).toISOString());
      await queue(1, U, 'ISSUE', '3');
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '5' })).resolves.toMatchObject({ status: 'block' });

      // A phone 3 h behind: asOf looks 3 h in the future, but the cache was fetched 2 h ago by this clock.
      await cache(new Date(Date.now() + 3 * 60 * 60_000).toISOString());
      vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '5' })).resolves.toMatchObject({
        status: 'warn', reason: 'STALE',
      });
    });

    it('treats the cache as stale after a sync applied entries, until a refresh succeeds', async () => {
      await cache(new Date().toISOString());
      const [receipt] = await queue(1, U, 'RECEIPT', '2');
      // 6 + queued 2 = 8: an issue of 7 passes.
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '7' })).resolves.toMatchObject({ status: 'ok' });

      stubApi({ '/sync/commands': reply(200, { results: [{ id: receipt!.id, status: 'APPLIED' }] }) });
      const failing = () => refreshReference(() => Promise.reject(new Error('offline')), U.id);
      await engine({ refreshReference: failing }).syncNow();

      // The receipt left the queue, and the cached 6 predates it: warn, never block on it.
      expect(isReferenceStale(await readReference(U.id))).toBe(true);
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '7' })).resolves.toMatchObject({
        status: 'warn', reason: 'STALE', available: '6',
      });

      // A refresh that succeeds afterwards is fresh again.
      await refreshReference(async () => reference({ balances: [{ projectId: P, itemId: ITEM, qty: '8' }] }), U.id);
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '9' })).resolves.toMatchObject({ status: 'block' });
    });

    it('marks a refresh stale when a sync applied entries while it was in flight', async () => {
      await signedInSnapshot();
      const [receipt] = await queue(1, U, 'RECEIPT', '2');
      let release!: (r: SyncReference) => void;
      const refreshing = refreshReference(() => new Promise<SyncReference>((resolve) => { release = resolve; }), U.id);
      stubApi({ '/sync/commands': reply(200, { results: [{ id: receipt!.id, status: 'APPLIED' }] }) });
      await engine().syncNow();
      release(reference());
      await refreshing;
      expect(isReferenceStale(await readReference(U.id))).toBe(true);
    });

    it('warns, never refuses, with no cache', async () => {
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '5' })).resolves.toMatchObject({
        status: 'warn', reason: 'NO_CACHE', available: null,
      });
    });

    it('adds queued inbound entries (receipt, adjustment IN, transfer receive) and ignores other users and other ledgers', async () => {
      const transfer = {
        id: '33333333-3333-4333-8333-333333333333',
        to: { id: P, name: 'Site' },
        lines: [{ id: '44444444-4444-4444-8444-444444444444', item: { id: ITEM } }],
      } as unknown as SyncReference['incomingTransfers'][number];
      await cache(new Date().toISOString(), { incomingTransfers: [transfer] });
      await queue(1, U, 'RECEIPT', '2');
      await enqueueCommand({ type: 'ADJUSTMENT', payload: { ...issuePayload('1'), direction: 'IN' }, userId: U.id, userName: U.name, deviceId: DEVICE });
      await enqueueCommand({ type: 'ADJUSTMENT', payload: { ...issuePayload('4'), direction: 'OUT' }, userId: U.id, userName: U.name, deviceId: DEVICE });
      await enqueueCommand({
        type: 'TRANSFER_RECEIVE',
        payload: { transferId: transfer.id, occurredAt: '2026-12-04T08:00:00.000Z', lines: [{ lineId: transfer.lines[0]!.id, receivedQty: '5' }] },
        userId: U.id, userName: U.name, deviceId: DEVICE,
      });
      await queue(1, OTHER, 'ISSUE', '6');
      await enqueueCommand({ type: 'ISSUE', payload: { ...issuePayload('6'), itemId: '55555555-5555-4555-8555-555555555555' }, userId: U.id, userName: U.name, deviceId: DEVICE });

      // 6 − 4 + 2 + 1 + 5 = 10
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '10' })).resolves.toMatchObject({
        status: 'ok', queuedOut: '4', queuedIn: '8', available: '10',
      });
      await expect(earlyBalanceCheck({ userId: U.id, projectId: P, itemId: ITEM, qty: '10.5' })).resolves.toMatchObject({ status: 'block' });
    });
  });

  describe('the reference cache', () => {
    it('replaces the cache whole, tagged with its user', async () => {
      await signedInSnapshot();
      await refreshReference(async () => reference({}, '2026-12-04T08:00:00.000Z'), U.id);
      await refreshReference(async () => reference({ balances: [] }, '2026-12-04T09:00:00.000Z'), U.id);
      const cached = await readReference(U.id);
      expect(cached).toMatchObject({ userId: U.id, asOf: '2026-12-04T09:00:00.000Z' });
      expect(cached!.data.balances).toEqual([]);
      expect(await db.reference.where('key').equals('snapshot').count()).toBe(1);
      expect(await readReference(OTHER.id)).toBeNull();
    });

    it('keeps the stale counter going up across refreshes and sign-outs', async () => {
      await signedInSnapshot();
      const [receipt] = await queue(1, U, 'RECEIPT', '2');
      stubApi({ '/sync/commands': reply(200, { results: [{ id: receipt!.id, status: 'APPLIED' }] }) });
      await engine().syncNow();
      expect(await readGeneration()).toBe(1);
      await refreshReference(async () => reference(), U.id);
      expect(await readGeneration()).toBe(1);
      await clearSessionData();
      expect(await readGeneration()).toBe(1);
    });

    it('writes nothing when the refresh lands after a sign-out', async () => {
      await expect(refreshReference(async () => reference(), U.id)).resolves.toBe(false);
      expect(await db.reference.count()).toBe(0);
    });

    it('writes nothing when another tab signs out just before the write commits (the snapshot is read inside the transaction, M-1)', async () => {
      await signedInSnapshot();
      const real = db.transaction.bind(db) as (...args: unknown[]) => Promise<unknown>;
      // Another tab's sign-out commits between this tab's check and its write (Dexie queues the two transactions).
      vi.spyOn(db, 'transaction').mockImplementationOnce(((...args: unknown[]) =>
        db.session.delete('snapshot').then(() => real(...args))) as never);
      await expect(refreshReference(async () => reference(), U.id)).resolves.toBe(false);
      expect(await db.reference.count()).toBe(0);
      vi.restoreAllMocks();
    });
  });
});
