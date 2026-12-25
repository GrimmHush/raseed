import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { NeedsConnection } from '../routes/NeedsConnection';
import { readSnapshot } from '../offline/session';
import { seedReference, seedSnapshot, sessionReply, unreachable, user, company } from '../test/offlineFixtures';
import { db } from '../offline/db';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { AuthProvider, PING_CONFIRM_MS, RECHECK_DELAYS_MS, useAuth } from './AuthProvider';

/**
 * Fix round 1 (I1, M1): when a mid-session failure moves the app into offline mode, and how it comes back. The pings
 * are AuthProvider's checkConnection on the one offline flag (M13-h). A storekeeper with nothing queued: no sync engine
 * here at all, so only the pings and the backoff can bring the app back.
 */

let auth: ReturnType<typeof useAuth> | null = null;
function Probe() {
  auth = useAuth();
  return <p data-testid="mode">{auth.session ? (auth.offline ? 'offline' : 'online') : 'out'}</p>;
}

const mode = () => screen.getByTestId('mode').textContent;
const fail = () => unreachable();

/** React and fake-indexeddb settle on setImmediate, which stays real under these fake timers. */
async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i += 1) await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
}
async function until(check: () => boolean) {
  for (let i = 0; i < 500; i += 1) {
    if (check()) return;
    await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  }
  throw new Error('until: condition never held');
}
const advance = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await settle();
};
/** Starts a call and ignores its outcome: what matters is what the app does after it. */
const fire = (path: string) => { void auth!.authedFetch(path).catch(() => undefined); };

async function bootOnline(handlers: Parameters<typeof stubApi>[0]) {
  const mock = stubApi({ '/auth/refresh': sessionReply('STOREKEEPER'), ...handlers });
  render(<AuthProvider><Probe /></AuthProvider>);
  await until(() => mode() === 'online');
  return mock;
}

describe('checkConnection: entering offline mode mid-session (fix round 1, I1)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    auth = null;
  });

  it('one failed ping alone does not go offline', async () => {
    let pings = 0;
    const mock = await bootOnline({
      '/data': fail,
      '/health/live': () => { pings += 1; return pings === 1 ? fail() : reply(200, { status: 'ok' }); },
    });
    fire('/data');
    await settle();
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
    expect(mode()).toBe('online');
    await advance(PING_CONFIRM_MS);
    expect(callsTo(mock, '/health/live')).toHaveLength(2);
    expect(mode()).toBe('online');
  });

  it('two failed pings about 3 s apart go offline, and not before the second', async () => {
    const mock = await bootOnline({ '/data': fail, '/health/live': fail });
    fire('/data');
    await advance(PING_CONFIRM_MS - 1);
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
    expect(mode()).toBe('online');
    await advance(1);
    expect(callsTo(mock, '/health/live')).toHaveLength(2);
    expect(mode()).toBe('offline');
  });

  it('a successful sibling response between the pings cancels', async () => {
    const mock = await bootOnline({ '/data': fail, '/ok': reply(200, { fine: true }), '/health/live': fail });
    fire('/data');
    await settle();
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
    await act(async () => { await auth!.authedFetch('/ok'); });
    await advance(PING_CONFIRM_MS);
    expect(mode()).toBe('online');
    // Called off before the second ping: the API has just answered.
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
  });

  it('a failure after that answer is newer evidence: the check it joins still goes offline', async () => {
    const mock = await bootOnline({ '/data': fail, '/ok': reply(200, { fine: true }), '/health/live': fail });
    fire('/data');
    await settle();
    await act(async () => { await auth!.authedFetch('/ok'); });
    fire('/data');
    await advance(PING_CONFIRM_MS);
    expect(callsTo(mock, '/health/live')).toHaveLength(2);
    expect(mode()).toBe('offline');
  });

  it('a failure sent BEFORE that answer is older evidence: it joins the check without reviving it (final review I4)', async () => {
    // C goes out before B's answer and fails after it (a half-open socket timing out). Its failure says nothing about
    // the server after B answered, so the check B called off stays called off, even though ping 2 would fail.
    let failC!: () => void;
    const mock = await bootOnline({
      '/data': fail,
      '/ok': reply(200, { fine: true }),
      '/slow': () => new Promise<never>((_, reject) => { failC = () => reject(new TypeError('Failed to fetch')); }),
      '/health/live': fail,
    });
    fire('/data');
    await settle();
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
    fire('/slow');
    await settle();
    await act(async () => { await auth!.authedFetch('/ok'); });
    act(() => { failC(); });
    await settle();
    await advance(PING_CONFIRM_MS);
    expect(mode()).toBe('online');
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
  });

  it('the same, with the success arriving DURING ping 2: the older failure does not let ping 2 set offline (final review I4)', async () => {
    let failC!: () => void;
    let failPing2!: () => void;
    let pings = 0;
    const mock = await bootOnline({
      '/data': fail,
      '/ok': reply(200, { fine: true }),
      '/slow': () => new Promise<never>((_, reject) => { failC = () => reject(new TypeError('Failed to fetch')); }),
      '/health/live': () => {
        pings += 1;
        return pings === 1 ? fail() : new Promise<never>((_, reject) => { failPing2 = () => reject(new TypeError('Failed to fetch')); });
      },
    });
    fire('/data');
    await settle();
    fire('/slow');
    await settle();
    await advance(PING_CONFIRM_MS);
    expect(callsTo(mock, '/health/live')).toHaveLength(2);
    // Ping 2 is out: B answers, then C (sent before B) fails and joins, then ping 2 fails.
    await act(async () => { await auth!.authedFetch('/ok'); });
    act(() => { failC(); });
    await settle();
    act(() => { failPing2(); });
    await settle();
    expect(mode()).toBe('online');
    expect(callsTo(mock, '/health/live')).toHaveLength(2);
  });

  it('a refused answer from the API (a 4xx) between the pings cancels too: the API is there', async () => {
    await bootOnline({ '/data': fail, '/nope': reply(404, { code: 'NOT_FOUND' }), '/health/live': fail });
    fire('/data');
    await settle();
    fire('/nope');
    await advance(PING_CONFIRM_MS);
    expect(mode()).toBe('online');
  });

  it('a login (a new session accepted) during the pings cancels', async () => {
    await bootOnline({ '/data': fail, '/health/live': fail });
    fire('/data');
    await settle();
    act(() => { auth!.acceptSession({ accessToken: 'fresh', user: user('STOREKEEPER') as never, company }); });
    await advance(PING_CONFIRM_MS);
    expect(mode()).toBe('online');
  });

  it('a logout during the pings cancels: no offline mode for a session that is gone', async () => {
    await bootOnline({ '/data': fail, '/health/live': fail, '/auth/logout': reply(204) });
    fire('/data');
    await settle();
    await act(async () => { await auth!.logout(); });
    await advance(PING_CONFIRM_MS);
    expect(mode()).toBe('out');
    expect(auth!.offline).toBe(false);
  });

  it('with no session held (signed out), failed pings never set offline mode', async () => {
    const mock = stubApi({ '/auth/refresh': reply(401, { code: 'UNAUTHENTICATED' }), '/data': fail, '/health/live': fail });
    render(<AuthProvider><Probe /></AuthProvider>);
    await until(() => auth !== null && !auth.restoring);
    fire('/data');
    await advance(PING_CONFIRM_MS);
    expect(callsTo(mock, '/health/live')).toHaveLength(2);
    expect(mode()).toBe('out');
    expect(auth!.offline).toBe(false);
  });

  it('a token refresh during the pings cancels', async () => {
    let refreshes = 0;
    let expired = 0;
    await bootOnline({
      '/auth/refresh': () => {
        refreshes += 1;
        return sessionReply('STOREKEEPER');
      },
      '/data': fail,
      '/health/live': fail,
      // An expired token: refreshed (a new session accepted), then the replay hangs. No answer arrives and no new
      // failure, so only the refresh can call the pings off.
      '/expired': () => {
        expired += 1;
        return expired === 1 ? reply(401, { code: 'UNAUTHENTICATED' }) : new Promise<never>(() => undefined);
      },
    });
    fire('/data');
    await settle();
    fire('/expired');
    await settle();
    expect(refreshes).toBe(2);
    await advance(PING_CONFIRM_MS);
    expect(mode()).toBe('online');
  });

  it('overlapping triggers share one check: two pings in all, not four', async () => {
    const mock = await bootOnline({ '/a': fail, '/b': fail, '/health/live': fail });
    fire('/a');
    fire('/b');
    await settle();
    fire('/a');
    await advance(PING_CONFIRM_MS);
    expect(callsTo(mock, '/health/live')).toHaveLength(2);
    expect(mode()).toBe('offline');
  });

  it.each([502, 503, 504])('a %i from the proxy triggers the ping', async (status) => {
    const mock = await bootOnline({ '/data': reply(status, {}), '/health/live': reply(200, { status: 'ok' }) });
    fire('/data');
    await settle();
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
    expect(mode()).toBe('online');
  });

  it.each([502, 503, 504])('a %i on the refresh of an expired token keeps the session and its cache, and pings (final review M2)', async (status) => {
    let refreshes = 0;
    const mock = await bootOnline({
      '/auth/refresh': () => { refreshes += 1; return refreshes === 1 ? sessionReply('STOREKEEPER') : reply(status, {}); },
      '/data': reply(401, { code: 'UNAUTHENTICATED' }),
      '/health/live': reply(200, { status: 'ok' }),
    });
    await seedReference();
    await expect(auth!.authedFetch('/data')).rejects.toMatchObject({ status });
    await settle();
    expect(mode()).toBe('online');
    expect(auth!.notice).toBeNull();
    expect(await readSnapshot()).not.toBeNull();
    expect(await db.reference.get('snapshot')).toBeDefined();
    // A connectivity doubt, decided by the pings like a NETWORK failure.
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
  });

  it('a 401 on the refresh of an expired token still signs out and clears the cache (final review M2)', async () => {
    let refreshes = 0;
    await bootOnline({
      '/auth/refresh': () => { refreshes += 1; return refreshes === 1 ? sessionReply('STOREKEEPER') : reply(401, { code: 'UNAUTHENTICATED' }); },
      '/data': reply(401, { code: 'UNAUTHENTICATED' }),
    });
    await seedReference();
    await expect(auth!.authedFetch('/data')).rejects.toMatchObject({ status: 401 });
    await settle();
    expect(mode()).toBe('out');
    expect(auth!.notice).toBe('UNAUTHENTICATED');
    expect(await readSnapshot()).toBeNull();
    expect(await db.reference.get('snapshot')).toBeUndefined();
  });

  it('a 500 does not trigger the ping', async () => {
    const mock = await bootOnline({ '/data': reply(500, { code: 'INTERNAL' }), '/health/live': reply(200, { status: 'ok' }) });
    fire('/data');
    await advance(PING_CONFIRM_MS);
    expect(callsTo(mock, '/health/live')).toHaveLength(0);
  });

  it('after a mid-session entry, re-pings at 15 s, 30 s and 60 s, and comes back once the server answers, well before the tick', async () => {
    let serverUp = true;
    let refreshes = 0;
    const mock = await bootOnline({
      '/auth/refresh': () => { refreshes += 1; return refreshes === 1 || serverUp ? sessionReply('STOREKEEPER') : fail(); },
      '/data': fail,
      '/health/live': () => (serverUp ? reply(200, { status: 'ok' }) : fail()),
    });
    serverUp = false;
    fire('/data');
    await advance(PING_CONFIRM_MS);
    expect(mode()).toBe('offline');
    const pings = () => callsTo(mock, '/health/live').length;
    expect(pings()).toBe(2);

    await advance(RECHECK_DELAYS_MS[0] - 1);
    expect(pings()).toBe(2);
    await advance(1);
    expect(pings()).toBe(3);
    expect(mode()).toBe('offline');

    await advance(RECHECK_DELAYS_MS[1]);
    expect(pings()).toBe(4);
    expect(mode()).toBe('offline');

    // The server is back (the browser never fires `online`): the 60 s re-ping finds it and reconnects.
    serverUp = true;
    await advance(RECHECK_DELAYS_MS[2]);
    await until(() => mode() === 'online');
    expect(pings()).toBe(5);
    expect(refreshes).toBe(2);

    // Back online: the schedule stops.
    await advance(10 * 60_000);
    expect(pings()).toBe(5);
  });

  it('the backoff starts again at 15 s after the next entry', async () => {
    let serverUp = true;
    let refreshes = 0;
    const mock = await bootOnline({
      '/auth/refresh': () => { refreshes += 1; return refreshes === 1 || serverUp ? sessionReply('STOREKEEPER') : fail(); },
      '/data': fail,
      '/health/live': () => (serverUp ? reply(200, { status: 'ok' }) : fail()),
    });
    const pings = () => callsTo(mock, '/health/live').length;
    serverUp = false;
    fire('/data');
    await advance(PING_CONFIRM_MS);
    await advance(RECHECK_DELAYS_MS[0] + RECHECK_DELAYS_MS[1]);
    serverUp = true;
    await advance(RECHECK_DELAYS_MS[2]);
    await until(() => mode() === 'online');

    serverUp = false;
    fire('/data');
    await advance(PING_CONFIRM_MS);
    expect(mode()).toBe('offline');
    const before = pings();
    await advance(RECHECK_DELAYS_MS[0]);
    expect(pings()).toBe(before + 1);
  });
});

describe('cold start with the API down behind the proxy (final review I3)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    auth = null;
  });

  it.each([502, 503, 504])('a %i on the boot refresh opens offline mode from the snapshot, and re-pings on the backoff', async (status) => {
    await seedSnapshot('STOREKEEPER');
    let up = false;
    const mock = stubApi({
      '/auth/refresh': () => (up ? sessionReply('STOREKEEPER') : reply(status, {})),
      '/health/live': () => (up ? reply(200, { status: 'ok' }) : reply(status, {})),
    });
    render(<AuthProvider><Probe /></AuthProvider>);
    await until(() => mode() === 'offline');
    // The browser is online, so no `online` event will come: the backoff brings it back.
    up = true;
    await advance(RECHECK_DELAYS_MS[0]);
    await until(() => mode() === 'online');
    expect(callsTo(mock, '/health/live')).toHaveLength(1);
  });

  it('a 401 on the boot refresh stays signed out and drops the snapshot', async () => {
    await seedSnapshot('STOREKEEPER');
    stubApi({ '/auth/refresh': reply(401, { code: 'UNAUTHENTICATED' }) });
    render(<AuthProvider><Probe /></AuthProvider>);
    await until(() => auth !== null && !auth.restoring);
    await settle();
    expect(mode()).toBe('out');
    expect(await readSnapshot()).toBeNull();
  });
});

describe('NeedsConnection: Try again (fix round 1, I1)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    auth = null;
  });

  async function openOffline(serverUp: () => boolean) {
    await seedSnapshot('STOREKEEPER');
    const mock = stubApi({
      '/auth/refresh': () => (serverUp() ? sessionReply('STOREKEEPER') : unreachable()),
      '/health/live': () => (serverUp() ? reply(200, { status: 'ok' }) : unreachable()),
    });
    render(<AuthProvider><MemoryRouter><Probe /><NeedsConnection onReachable={() => undefined} /></MemoryRouter></AuthProvider>);
    await waitFor(() => expect(mode()).toBe('offline'));
    await screen.findByRole('button', { name: 'Try again' });
    return mock;
  }

  it('Try again reconnects when the server answers', async () => {
    let up = false;
    const mock = await openOffline(() => up);
    up = true;
    await act(async () => { screen.getByRole('button', { name: 'Try again' }).click(); });
    await waitFor(() => expect(mode()).toBe('online'));
    expect(callsTo(mock, '/health/live').length).toBeGreaterThanOrEqual(1);
  });

  it('Try again with the server still away says so and stays offline', async () => {
    await openOffline(() => false);
    await act(async () => { screen.getByRole('button', { name: 'Try again' }).click(); });
    expect(await screen.findByText('Still no connection to the server. The app keeps trying on its own.')).toBeInTheDocument();
    expect(mode()).toBe('offline');
  });
});
