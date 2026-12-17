import { CLIENT_LEVEL } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readInstall, resetInstallStore, capture } from '../pwa/installStore';
import {
  ApiError, apiFetch, recentRequestIds, RECENT_REQUEST_IDS, resetClientLevelForTests, resetRecentRequestIdsForTests, withTimeout,
} from './client';
import { reportError } from '../observability/sentry';

vi.mock('../observability/sentry', () => ({ reportError: vi.fn() }));

function mockFetch(status: number, body: unknown, ok = status < 400) {
  return vi.fn().mockResolvedValue({
    ok, status,
    json: async () => body,
    headers: new Headers({ 'content-type': 'application/json' }),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('apiFetch', () => {
  it('returns the parsed body on success', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { id: '1' }));
    await expect(apiFetch<{ id: string }>('/me')).resolves.toEqual({ id: '1' });
  });

  it('sends credentials so the httpOnly refresh cookie travels', async () => {
    const f = mockFetch(200, {});
    vi.stubGlobal('fetch', f);
    await apiFetch('/me');
    expect(f.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' });
  });

  it('requests the API on the page origin under /api', async () => {
    // The one line that decides origin, cookie path match and proxy use.
    const f = mockFetch(200, {});
    vi.stubGlobal('fetch', f);
    await apiFetch('/auth/refresh', { method: 'POST' });
    expect(f.mock.calls[0]?.[0]).toBe('/api/auth/refresh');
  });

  it('throws an ApiError carrying the stable code', async () => {
    vi.stubGlobal('fetch', mockFetch(409, { code: 'EMAIL_TAKEN' }));
    await expect(apiFetch('/auth/signup', { method: 'POST' })).rejects.toMatchObject({
      code: 'EMAIL_TAKEN',
      status: 409,
    });
  });

  it('exposes validation field details', async () => {
    vi.stubGlobal('fetch', mockFetch(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'email', code: 'invalid_string' }] } }));
    const error = await apiFetch('/auth/signup', { method: 'POST' }).catch((e: unknown) => e as ApiError);
    expect((error as ApiError).details).toEqual({ fields: [{ path: 'email', code: 'invalid_string' }] });
  });

  it('maps a network failure to the NETWORK code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('maps an unparseable error body to INTERNAL rather than throwing a parse error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 502,
      json: async () => { throw new SyntaxError('not json'); },
      headers: new Headers(),
    }));
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'INTERNAL', status: 502 });
  });

  it('attaches the bearer token when one is set', async () => {
    const f = mockFetch(200, {});
    vi.stubGlobal('fetch', f);
    await apiFetch('/me', {}, 'token-123');
    expect((f.mock.calls[0]?.[1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer token-123' });
  });

  it('sends a FormData body with no content-type, so the browser sets the multipart boundary', async () => {
    const f = mockFetch(200, {});
    vi.stubGlobal('fetch', f);
    const form = new FormData();
    form.append('kind', 'ITEMS');
    await apiFetch('/imports', { method: 'POST', body: form }, 'tok');
    const headers = (f.mock.calls[0]?.[1] as RequestInit).headers as Record<string, string>;
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain('content-type');
    expect(headers.authorization).toBe('Bearer tok');
    expect((f.mock.calls[0]?.[1] as RequestInit).body).toBe(form);
  });

  it('still sends JSON content-type for a string body', async () => {
    const f = mockFetch(200, {});
    vi.stubGlobal('fetch', f);
    await apiFetch('/x', { method: 'POST', body: '{}' });
    expect(((f.mock.calls[0]?.[1] as RequestInit).headers as Record<string, string>)['content-type']).toBe('application/json');
  });
});

describe('advisory client level (M13-e)', () => {
  const requireUpdate = vi.hoisted(() => vi.fn());
  vi.mock('../pwa/updateStore', () => ({ requireUpdate }));

  function withLevel(level: string | null, status = 200, body: unknown = { ok: true }) {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (level !== null) headers.set('x-raseed-min-client', level);
    return vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body, headers });
  }
  // Final review M7: the latch is module state; each test starts from a fresh page load.
  beforeEach(() => resetClientLevelForTests());
  afterEach(() => requireUpdate.mockClear());

  it('a response whose X-Raseed-Min-Client exceeds CLIENT_LEVEL requires an update once', async () => {
    vi.stubGlobal('fetch', withLevel(String(CLIENT_LEVEL + 1)));
    await apiFetch('/me');
    await apiFetch('/me');
    expect(requireUpdate).toHaveBeenCalledTimes(1);
  });

  it('a lower or missing header does nothing', async () => {
    for (const level of [String(CLIENT_LEVEL), '0', null, 'garbage']) {
      vi.stubGlobal('fetch', withLevel(level));
      await apiFetch('/me');
    }
    expect(requireUpdate).not.toHaveBeenCalled();
  });

  it('the request still resolves normally', async () => {
    vi.stubGlobal('fetch', withLevel(String(CLIENT_LEVEL + 1), 200, { id: '1' }));
    await expect(apiFetch('/me')).resolves.toEqual({ id: '1' });
    // The header was acted on (not skipped by a latch left over from another test), and the answer still came back.
    expect(requireUpdate).toHaveBeenCalledTimes(1);
  });

  it('an error answer with the header still rejects with its own code, and prompts the update', async () => {
    vi.stubGlobal('fetch', withLevel(String(CLIENT_LEVEL + 1), 404, { code: 'NOT_FOUND' }));
    await expect(apiFetch('/me')).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(requireUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('withTimeout', () => {
  afterEach(() => vi.useRealTimers());

  it('clears its timer once the request settles, either way', async () => {
    vi.useFakeTimers();
    await expect(withTimeout(60_000, async () => 'ok')).resolves.toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
    await expect(withTimeout(60_000, async () => { throw new Error('no'); })).rejects.toThrow('no');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts after the given time, which apiFetch reports as NETWORK', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })));
    const call = withTimeout(60_000, (signal) => apiFetch('/x', { signal }));
    const settled = expect(call).rejects.toMatchObject({ code: 'NETWORK', status: 0 });
    await vi.advanceTimersByTimeAsync(60_000);
    await settled;
  });
});

describe('apiFetch and the install prompt (M13-g, T8-b)', () => {
  const engaged = () => {
    // Visible needs something to offer; hand it a captured prompt.
    capture(Object.assign(new Event('beforeinstallprompt'), { prompt: async () => {}, userChoice: new Promise<never>(() => {}) }));
    return readInstall().visible;
  };
  const run = async (path: string, init: RequestInit, status = 200) => {
    resetInstallStore();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
    vi.stubGlobal('fetch', mockFetch(status, {}));
    await apiFetch(path, init).catch(() => {});
    return engaged();
  };

  it.each([
    ['an item create', '/items', 'POST'],
    ['an approval', '/edit-requests/abc/approve', 'POST'],
    ['an update', '/company', 'PATCH'],
    ['a replace', '/projects/1', 'PUT'],
    ['a delete', '/assets/1', 'DELETE'],
  ])('%s engages on a 2xx', async (_name, path, method) => {
    expect(await run(path, { method })).toBe(true);
  });

  it('a failed write does not', async () => {
    expect(await run('/items', { method: 'POST' }, 409)).toBe(false);
  });

  it('a GET (or no method) does not', async () => {
    expect(await run('/items', {})).toBe(false);
    expect(await run('/items', { method: 'GET' })).toBe(false);
  });

  it.each(['/auth/login', '/auth/refresh', '/auth/logout', '/auth/change-password', '/auth/reset-password', '/sync/commands', '/platform/auth/login'])(
    'a POST to %s does not',
    async (path) => {
      expect(await run(path, { method: 'POST' })).toBe(false);
    },
  );

  // Final review M4: a preference or a resend is not the first save D-104 waits for.
  it.each([
    ['switching language', '/me/locale', 'PATCH'],
    ['resending the verification email', '/me/verification-email', 'POST'],
    // M14 (D-110): a sign-in setting, not work saved.
    ['turning on two-step sign-in', '/me/mfa/enroll/confirm', 'POST'],
    ['new recovery codes', '/me/mfa/recovery-codes', 'POST'],
    // M17c Task 3: a page load showing the terms banner, or dismissing it, is not work saved.
    ['the terms banner shown', '/legal/banner-seen', 'POST'],
    ['the terms banner dismissed', '/legal/banner-dismiss', 'POST'],
  ])('%s does not', async (_name, path, method) => {
    expect(await run(path, { method })).toBe(false);
  });
});

// M15 (C9, D-127): the request id of an API error.
describe('ApiError.requestId', () => {
  const RID = '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f70';
  const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    vi.fn().mockResolvedValue({
      ok: false, status,
      json: async () => { if (body === undefined) throw new SyntaxError('not json'); return body; },
      headers: new Headers(headers),
    });
  const failure = (fetchMock: ReturnType<typeof vi.fn>) => {
    vi.stubGlobal('fetch', fetchMock);
    return apiFetch('/items').then(
      (): ApiError => { throw new Error('expected a failure'); },
      (e: unknown) => e as ApiError,
    );
  };
  beforeEach(() => vi.mocked(reportError).mockClear());

  it('is the body\'s requestId', async () => {
    const e = await failure(answer(409, { code: 'SEAT_LIMIT', requestId: RID }, { 'x-request-id': 'header-id' }));
    expect(e.requestId).toBe(RID);
  });

  it('falls back to the x-request-id header when the body has none (a proxy page)', async () => {
    const e = await failure(answer(500, undefined, { 'x-request-id': RID }));
    expect(e).toMatchObject({ code: 'INTERNAL', requestId: RID });
  });

  it('is absent when neither has one', async () => {
    expect((await failure(answer(409, { code: 'SEAT_LIMIT' }))).requestId).toBeUndefined();
  });

  it('an INTERNAL answer is reported once with its request id; a domain refusal and a gateway error are not', async () => {
    const internal = await failure(answer(500, { code: 'INTERNAL', requestId: RID }));
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(internal, { requestId: RID });
    await failure(answer(409, { code: 'SEAT_LIMIT', requestId: RID }));
    await failure(answer(502, undefined));
    expect(reportError).toHaveBeenCalledTimes(1);
  });
});

describe('recentRequestIds (M18 Task 10, D-167)', () => {
  const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const reply = (status: number, headers: Record<string, string>, body: unknown = {}) =>
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body, headers: new Headers(headers) }));
  beforeEach(() => resetRecentRequestIdsForTests());

  it('keeps the x-request-id of every answer, success too, newest first, the last five', async () => {
    for (let n = 1; n <= RECENT_REQUEST_IDS + 2; n += 1) {
      reply(200, { 'x-request-id': id(n) });
      await apiFetch('/me');
    }
    expect(RECENT_REQUEST_IDS).toBe(5);
    expect(recentRequestIds()).toEqual([id(7), id(6), id(5), id(4), id(3)]);
  });

  it('keeps an error body\'s id, ahead of a different header id, and lists a repeat once', async () => {
    reply(200, { 'x-request-id': id(1) });
    await apiFetch('/me');
    reply(409, { 'x-request-id': id(2) }, { code: 'SEAT_LIMIT', requestId: id(3) });
    await apiFetch('/users', { method: 'POST' }).catch(() => undefined);
    reply(200, { 'x-request-id': id(1) });
    await apiFetch('/me');
    expect(recentRequestIds()).toEqual([id(1), id(3), id(2)]);
  });

  it('keeps nothing that is not an API request id (a proxy header, a stray value, a network failure)', async () => {
    reply(502, { 'x-request-id': 'Bearer secret-token' });
    await apiFetch('/me').catch(() => undefined);
    reply(409, {}, { code: 'SEAT_LIMIT', requestId: 'someone@example.com' });
    await apiFetch('/me').catch(() => undefined);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await apiFetch('/me').catch(() => undefined);
    expect(recentRequestIds()).toEqual([]);
  });

  it('is read-only to callers', async () => {
    reply(200, { 'x-request-id': id(1) });
    await apiFetch('/me');
    expect(() => (recentRequestIds() as string[]).push('x')).toThrow();
  });
});
