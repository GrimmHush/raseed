import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18next from 'i18next';
import { initI18n, localeChunks, setLocale } from '../i18n';
import { db } from '../offline/db';
import { isLogoutPending, readSnapshot, readStoragePersisted, setLogoutPending, settled } from '../offline/session';
import { callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { clearRecentRequestIds, recentRequestIds } from '../api/client';
import { AuthProvider, useAuth } from './AuthProvider';

const session = (token: string, locale: 'en' | 'ar' = 'en') => ({
  accessToken: token,
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale, homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: locale },
});

function Probe() {
  const { session: s, notice, restoring, offline, login, logout, authedFetch } = useAuth();
  return (
    <div>
      <p data-testid="state">{restoring ? 'restoring' : s ? `in:${s.accessToken}` : 'out'}</p>
      <p data-testid="who">{s ? `${s.user.name}/${s.user.role}` : ''}</p>
      <p data-testid="mode">{offline ? 'offline' : 'online'}</p>
      <p data-testid="notice">{notice ?? 'none'}</p>
      <button onClick={() => void login({ identifier: 'a@b.co', password: 'correct horse battery' })}>login</button>
      <button onClick={() => void authedFetch('/me/locale', { method: 'PATCH' }).catch(() => undefined)}>act</button>
      <button onClick={() => void Promise.all([
        authedFetch('/a').catch(() => undefined),
        authedFetch('/b').catch(() => undefined),
      ])}>act-twice</button>
      <button onClick={() => void logout()}>logout</button>
    </div>
  );
}

const state = () => screen.getByTestId('state');

async function loginFirst() {
  render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(state()).toHaveTextContent('out'));
  await userEvent.click(screen.getByText('login'));
  await waitFor(() => expect(state()).toHaveTextContent('in:tok1'));
}

describe('AuthProvider', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => vi.unstubAllGlobals());

  describe('restoring the session at boot', () => {
    it('adopts the session when the refresh cookie is valid', async () => {
      stubApi({ '/auth/refresh': reply(200, session('restored')) });
      render(<AuthProvider><Probe /></AuthProvider>);
      expect(state()).toHaveTextContent('restoring');
      await waitFor(() => expect(state()).toHaveTextContent('in:restored'));
    });

    it('stays signed out, quietly, when there is no valid cookie', async () => {
      stubApi();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(screen.getByTestId('notice')).toHaveTextContent('none');
    });

    it('stays signed out when offline', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(state()).toHaveTextContent('out'));
    });

    it('explains a replaced session found at boot', async () => {
      stubApi({ '/auth/refresh': reply(401, { code: 'SESSION_REPLACED' }) });
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('notice')).toHaveTextContent('SESSION_REPLACED'));
    });

    it('sends one refresh request even though StrictMode mounts twice', async () => {
      const api = stubApi({ '/auth/refresh': reply(200, session('restored')) });
      render(<StrictMode><AuthProvider><Probe /></AuthProvider></StrictMode>);
      await waitFor(() => expect(state()).toHaveTextContent('in:restored'));
      expect(callsTo(api, '/auth/refresh')).toHaveLength(1);
    });

    it('does not override the language the user chose with the stored one', async () => {
      stubApi({ '/auth/refresh': reply(200, session('restored', 'ar')) });
      await setLocale('en');
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(state()).toHaveTextContent('in:restored'));
      expect(document.documentElement.lang).toBe('en');
    });
  });

  // R6 (M12): the language is a chunk of its own. One that fails to load must not turn a good sign-in into an error.
  describe('a language chunk that fails to load at sign-in', () => {
    function LoginProbe() {
      const { session: s, login } = useAuth();
      const [outcome, setOutcome] = useState('idle');
      return (
        <div>
          <p data-testid="state">{s ? `in:${s.accessToken}` : 'out'}</p>
          <p data-testid="outcome">{outcome}</p>
          <button onClick={() => void login({ identifier: 'a@b.co', password: 'correct horse battery' }).then(() => setOutcome('ok'), () => setOutcome('error'))}>login</button>
        </div>
      );
    }

    afterEach(() => vi.restoreAllMocks());

    it('keeps the session and the current language', async () => {
      stubApi({ '/auth/login': reply(200, session('tok1', 'ar')) });
      await setLocale('en');
      // Arabic may be loaded by an earlier test in this file; the sign-in must have to fetch it.
      for (const ns of Object.keys(i18next.store.data.ar ?? {})) i18next.removeResourceBundle('ar', ns);
      const load = vi.spyOn(localeChunks, 'load').mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'));
      render(<AuthProvider><LoginProbe /></AuthProvider>);
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      await userEvent.click(screen.getByText('login'));
      await waitFor(() => expect(screen.getByTestId('outcome')).toHaveTextContent('ok'));
      expect(load).toHaveBeenCalledWith('ar');
      expect(state()).toHaveTextContent('in:tok1');
      expect(i18next.language).toBe('en');
      expect(document.documentElement.lang).toBe('en');
    });
  });

  describe('SESSION_REPLACED', () => {
    it('is an expected sign-out, not a generic error', async () => {
      const api = stubApi({
        '/auth/login': reply(200, session('tok1')),
        '/me/locale': reply(401, { code: 'SESSION_REPLACED' }),
      });
      await loginFirst();

      await userEvent.click(screen.getByText('act'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(screen.getByTestId('notice')).toHaveTextContent('SESSION_REPLACED');
      // The token went out as a bearer header, from React state, and no refresh was tried.
      expect((callsTo(api, '/me/locale')[0]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok1' });
      expect(callsTo(api, '/auth/refresh')).toHaveLength(1); // the boot attempt only
    });

    it('keeps the session on other API errors', async () => {
      stubApi({
        '/auth/login': reply(200, session('tok1')),
        '/me/locale': reply(500, { code: 'INTERNAL' }),
      });
      await loginFirst();
      await userEvent.click(screen.getByText('act'));
      await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in:tok1'));
      expect(screen.getByTestId('notice')).toHaveTextContent('none');
    });
  });

  describe('an expired access token', () => {
    it('refreshes once and replays the call with the new token', async () => {
      let hits = 0;
      const api = stubApi({
        '/auth/login': reply(200, session('tok1')),
        '/auth/refresh': (() => {
          let n = 0;
          return () => (n++ === 0 ? reply(401, { code: 'UNAUTHENTICATED' }) : reply(200, session('tok2')));
        })(),
        '/me/locale': () => (hits++ === 0 ? reply(401, { code: 'UNAUTHENTICATED' }) : reply(200, {})),
      });
      await loginFirst();

      await userEvent.click(screen.getByText('act'));
      await waitFor(() => expect(state()).toHaveTextContent('in:tok2'));
      const calls = callsTo(api, '/me/locale');
      expect(calls).toHaveLength(2);
      expect((calls[1]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok2' });
    });

    it('signs out with a translated notice when the refresh fails', async () => {
      stubApi({
        '/auth/login': reply(200, session('tok1')),
        '/me/locale': reply(401, { code: 'UNAUTHENTICATED' }),
      });
      await loginFirst();

      await userEvent.click(screen.getByText('act'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(screen.getByTestId('notice')).toHaveTextContent('UNAUTHENTICATED');
    });

    it('signs out at once on ACCOUNT_INACTIVE, without trying to refresh', async () => {
      const api = stubApi({
        '/auth/login': reply(200, session('tok1')),
        '/me/locale': reply(401, { code: 'ACCOUNT_INACTIVE' }),
      });
      await loginFirst();

      await userEvent.click(screen.getByText('act'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(screen.getByTestId('notice')).toHaveTextContent('ACCOUNT_INACTIVE');
      expect(callsTo(api, '/auth/refresh')).toHaveLength(1); // the boot attempt only
    });

    it('shares one refresh between calls that expire together', async () => {
      let a = 0;
      let b = 0;
            const api = stubApi({
        '/auth/login': reply(200, session('tok1')),
        '/auth/refresh': (() => {
          let n = 0;
          return () => (n++ === 0 ? reply(401, { code: 'UNAUTHENTICATED' }) : reply(200, session('tok2')));
        })(),
        '/a': () => (a++ ? reply(200, {}) : reply(401, { code: 'UNAUTHENTICATED' })),
        '/b': () => (b++ ? reply(200, {}) : reply(401, { code: 'UNAUTHENTICATED' })),
      });
      await loginFirst();

      await userEvent.click(screen.getByText('act-twice'));
      await waitFor(() => expect(state()).toHaveTextContent('in:tok2'));
      await waitFor(() => expect(callsTo(api, '/a')).toHaveLength(2));
      await waitFor(() => expect(callsTo(api, '/b')).toHaveLength(2));
      // One boot attempt plus ONE shared refresh, not one per expired call.
      expect(callsTo(api, '/auth/refresh')).toHaveLength(2);
    });

    it('still logs out when the token has expired, so the cookie is cleared server-side', async () => {
      let logouts = 0;
      const api = stubApi({
        '/auth/login': reply(200, session('tok1')),
        '/auth/refresh': (() => {
          let n = 0;
          return () => (n++ === 0 ? reply(401, { code: 'UNAUTHENTICATED' }) : reply(200, session('tok2')));
        })(),
        '/auth/logout': () => (logouts++ === 0 ? reply(401, { code: 'UNAUTHENTICATED' }) : reply(204)),
      });
      await loginFirst();

      await userEvent.click(screen.getByText('logout'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(callsTo(api, '/auth/logout')).toHaveLength(2);
      // A deliberate logout needs no "please log in" notice.
      expect(screen.getByTestId('notice')).toHaveTextContent('none');
    });
  });

  describe('offline (D-046)', () => {
    const DEVICE = 'device-1';
    const snapshot = {
      user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en' as const, homeProjectId: 'p1' },
      company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
      deviceId: DEVICE,
      savedAt: '2026-12-04T08:00:00.000Z',
    };
    const command = (id: string, userId = 'u') => ({
      id, type: 'ISSUE', payload: {}, createdAt: '2026-12-04T09:00:00.000Z', userId, userName: 'Saif', deviceId: DEVICE,
    });
    async function seed() {
      localStorage.setItem('raseed.deviceId', DEVICE);
      await db.session.bulkPut([{ key: 'deviceId', value: DEVICE }, { key: 'snapshot', value: snapshot }]);
      await db.reference.put({ key: 'current', value: { asOf: '2026-12-04T08:00:00.000Z' } });
    }
    const goOffline = () => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));

    it('writes the snapshot on login, without the token', async () => {
      stubApi({ '/auth/login': reply(200, session('tok1')) });
      await loginFirst();
      await waitFor(async () => expect(await readSnapshot()).toMatchObject({ user: { id: 'u', name: 'Saif' }, company: { id: 'c' } }));
      const stored = await readSnapshot();
      expect(stored?.deviceId).toBe(localStorage.getItem('raseed.deviceId'));
      expect(typeof stored?.savedAt).toBe('string');
      expect(JSON.stringify(await db.session.toArray())).not.toContain('tok1');
      expect(stored).not.toHaveProperty('accessToken');
    });

    it('writes the snapshot on a boot refresh too', async () => {
      stubApi({ '/auth/refresh': reply(200, session('restored')) });
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(async () => expect(await readSnapshot()).toMatchObject({ user: { name: 'Saif' } }));
    });

    it('opens in offline mode with the user from the snapshot when boot hits NETWORK', async () => {
      await seed();
      goOffline();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('offline'));
      expect(screen.getByTestId('who')).toHaveTextContent('Saif/STOREKEEPER');
      expect(state()).toHaveTextContent('in:'); // no token: none was stored
    });

    it('stays signed out offline when the snapshot belongs to another device id', async () => {
      await seed();
      localStorage.setItem('raseed.deviceId', 'device-2');
      await db.session.put({ key: 'deviceId', value: 'device-2' });
      goOffline();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(screen.getByTestId('mode')).toHaveTextContent('online');
    });

    it('does not use the snapshot when the refresh fails for another reason than NETWORK', async () => {
      await seed();
      stubApi({ '/auth/refresh': reply(500, { code: 'INTERNAL' }) });
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(await readSnapshot()).not.toBeNull();
    });

    it('leaves offline mode when the connection returns and the refresh succeeds', async () => {
      await seed();
      goOffline();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('offline'));

      stubApi({ '/auth/refresh': reply(200, session('tok2')) });
      window.dispatchEvent(new Event('online'));
      await waitFor(() => expect(state()).toHaveTextContent('in:tok2'));
      expect(screen.getByTestId('mode')).toHaveTextContent('online');
    });

    it('reconnects through the first authed call while offline', async () => {
      await seed();
      goOffline();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('offline'));

      const api = stubApi({ '/auth/refresh': reply(200, session('tok2')), '/me/locale': reply(200, {}) });
      await userEvent.click(screen.getByText('act'));
      await waitFor(() => expect(state()).toHaveTextContent('in:tok2'));
      expect((callsTo(api, '/me/locale')[0]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok2' });
    });

    it('shows the login page with the outbox kept when the reconnect finds the session replaced', async () => {
      await seed();
      await db.outbox.put(command('c1'));
      goOffline();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('offline'));

      stubApi({ '/auth/refresh': reply(401, { code: 'SESSION_REPLACED' }) });
      window.dispatchEvent(new Event('online'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(screen.getByTestId('notice')).toHaveTextContent('SESSION_REPLACED');
      expect(screen.getByTestId('mode')).toHaveTextContent('online');
      await waitFor(async () => expect(await readSnapshot()).toBeNull());
      expect(await db.reference.count()).toBe(0);
      expect(await db.outbox.count()).toBe(1);
    });

    it('clears the snapshot and reference but keeps the outbox on SESSION_REPLACED while online (B7)', async () => {
      stubApi({ '/auth/login': reply(200, session('tok1')), '/me/locale': reply(401, { code: 'SESSION_REPLACED' }) });
      await loginFirst();
      await waitFor(async () => expect(await readSnapshot()).not.toBeNull());
      await db.reference.put({ key: 'current', value: {} });
      await db.outbox.put(command('c1'));

      await userEvent.click(screen.getByText('act'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      await waitFor(async () => expect(await readSnapshot()).toBeNull());
      expect(await db.reference.count()).toBe(0);
      expect(await db.outbox.count()).toBe(1);
    });

    it('clears the snapshot when the boot refresh finds the account inactive', async () => {
      await seed();
      stubApi({ '/auth/refresh': reply(401, { code: 'ACCOUNT_INACTIVE' }) });
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('notice')).toHaveTextContent('ACCOUNT_INACTIVE'));
      await waitFor(async () => expect(await readSnapshot()).toBeNull());
    });

    it('signs the server session out at the next online boot after an offline sign-out', async () => {
      await seed();
      goOffline();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('offline'));
      await userEvent.click(screen.getByText('logout'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      await waitFor(async () => expect(await readSnapshot()).toBeNull());
      cleanup();

      // Back online: the refresh cookie is still valid, but the user asked to be signed out.
      const api = stubApi({ '/auth/refresh': reply(200, session('tok9')), '/auth/logout': reply(204) });
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(callsTo(api, '/auth/logout')).toHaveLength(1));
      expect((callsTo(api, '/auth/logout')[0]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok9' });
      expect(state()).toHaveTextContent('out');
      expect(await readSnapshot()).toBeNull();
    });

    // M18 T10 review M1 (D-167): the next user's problem report must not quote this user's requests.
    it('a deliberate sign-out clears the request ids a problem report would quote', async () => {
      clearRecentRequestIds();
      const RID = '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f70';
      stubApi({
        '/auth/login': { ...reply(200, session('tok1')), headers: new Headers({ 'x-request-id': RID }) },
        '/auth/logout': reply(204),
      });
      await loginFirst();
      expect(recentRequestIds()).toContain(RID);
      await userEvent.click(screen.getByText('logout'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(recentRequestIds()).toEqual([]);
    });

    // Final review Minor 4 (D-167): a token refresh that adopts another user's session (a sign-in in another tab, the
    // USER_CHANGED case) is a sign-out of this user too. The same user's refresh keeps the ids (control).
    it.each([
      { who: 'another user', id: 'u2', kept: false },
      { who: 'the same user (control)', id: 'u', kept: true },
    ])('a refresh that adopts $who: the earlier request ids kept = $kept', async ({ id, kept }) => {
      clearRecentRequestIds();
      const RID = '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f71';
      let hits = 0;
      stubApi({
        '/auth/login': { ...reply(200, session('tok1')), headers: new Headers({ 'x-request-id': RID }) },
        '/auth/refresh': (() => {
          let n = 0;
          return () => (n++ === 0 ? reply(401, { code: 'UNAUTHENTICATED' }) : reply(200, { ...session('tok2'), user: { ...session('tok2').user, id } }));
        })(),
        '/me/locale': () => (hits++ === 0 ? reply(401, { code: 'UNAUTHENTICATED' }) : reply(200, {})),
      });
      await loginFirst();
      expect(recentRequestIds()).toContain(RID);
      await userEvent.click(screen.getByText('act'));
      await waitFor(() => expect(state()).toHaveTextContent('in:tok2'));
      await waitFor(() => expect(hits).toBe(2));
      expect(recentRequestIds().includes(RID)).toBe(kept);
    });

    it('finishes at the next boot a sign-out the server answered with an error', async () => {
      stubApi({ '/auth/login': reply(200, session('tok1')), '/auth/logout': reply(500, { code: 'INTERNAL' }) });
      await loginFirst();
      await userEvent.click(screen.getByText('logout'));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      await waitFor(async () => expect(await isLogoutPending()).toBe(true));
      cleanup();

      const api = stubApi({ '/auth/refresh': reply(200, session('tok9')), '/auth/logout': reply(204) });
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(callsTo(api, '/auth/logout')).toHaveLength(1));
      expect((callsTo(api, '/auth/logout')[0]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok9' });
      await waitFor(async () => expect(await isLogoutPending()).toBe(false));
      expect(state()).toHaveTextContent('out');
    });

    it('forgets an unfinished offline sign-out once someone signs in again', async () => {
      await seed();
      goOffline();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('offline'));
      await userEvent.click(screen.getByText('logout'));
      await waitFor(async () => expect(await isLogoutPending()).toBe(true));

      // The connection is back and the next user signs in: the next boot must not sign them out.
      stubApi({ '/auth/login': reply(200, session('tok5')) });
      await userEvent.click(screen.getByText('login'));
      await waitFor(() => expect(state()).toHaveTextContent('in:tok5'));
      await waitFor(async () => expect(await isLogoutPending()).toBe(false));
    });

    it('asks once for persistent storage on the first sign-in and records the answer (B5)', async () => {
      const persist = vi.fn().mockResolvedValue(false);
      Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true });
      try {
        stubApi({ '/auth/login': reply(200, session('tok1')) });
        await loginFirst();
        await waitFor(async () => expect(await readStoragePersisted()).toBe(false));
        await userEvent.click(screen.getByText('login'));
        await waitFor(() => expect(state()).toHaveTextContent('in:tok1'));
        expect(persist).toHaveBeenCalledTimes(1);
      } finally {
        Reflect.deleteProperty(navigator, 'storage');
      }
    });

    it('lets sign-out clear the snapshot while the persistent-storage prompt is still unanswered', async () => {
      // Firefox asks the user; the promise can stay pending for as long as they ignore it.
      Object.defineProperty(navigator, 'storage', { value: { persist: () => new Promise<boolean>(() => undefined) }, configurable: true });
      try {
        stubApi({ '/auth/login': reply(200, session('tok1')), '/auth/logout': reply(204) });
        await loginFirst();
        await waitFor(async () => expect(await readSnapshot()).not.toBeNull());
        await userEvent.click(screen.getByText('logout'));
        await waitFor(() => expect(state()).toHaveTextContent('out'));
        await waitFor(async () => expect(await readSnapshot()).toBeNull());
      } finally {
        Reflect.deleteProperty(navigator, 'storage');
      }
    });

    it('signs in where the browser has no storage manager', async () => {
      stubApi({ '/auth/login': reply(200, session('tok1')) });
      await loginFirst();
      await settled();
      expect(await readStoragePersisted()).toBeNull();
    });

    it('asks for persistent storage after a boot refresh too (T3-d)', async () => {
      const persist = vi.fn().mockResolvedValue(true);
      Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true });
      try {
        stubApi({ '/auth/refresh': reply(200, session('restored')) });
        render(<AuthProvider><Probe /></AuthProvider>);
        await waitFor(() => expect(state()).toHaveTextContent('in:restored'));
        await waitFor(async () => expect(await readStoragePersisted()).toBe(true));
        expect(persist).toHaveBeenCalledTimes(1);
      } finally {
        Reflect.deleteProperty(navigator, 'storage');
      }
    });

    it('keeps an unfinished sign-out pending when the server answers the logout with an error', async () => {
      await setLogoutPending(true);
      const api = stubApi({ '/auth/refresh': reply(200, session('tok9')), '/auth/logout': reply(500, { code: 'INTERNAL' }) });
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(callsTo(api, '/auth/logout')).toHaveLength(1));
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      await settled();
      expect(await isLogoutPending()).toBe(true);
    });

    it('drops the pending sign-out when the server refuses the session it would end', async () => {
      await setLogoutPending(true);
      const api = stubApi({ '/auth/refresh': reply(200, session('tok9')), '/auth/logout': reply(401, { code: 'SESSION_REPLACED' }) });
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(callsTo(api, '/auth/logout')).toHaveLength(1));
      await waitFor(async () => expect(await isLogoutPending()).toBe(false));
    });

    it('refuses offline mode while a sign-out is still pending', async () => {
      await seed();
      await setLogoutPending(true);
      goOffline();
      render(<AuthProvider><Probe /></AuthProvider>);
      await waitFor(() => expect(state()).toHaveTextContent('out'));
      expect(screen.getByTestId('mode')).toHaveTextContent('online');
    });

    it('does not reconnect again through an authedFetch captured while offline', async () => {
      await seed();
      goOffline();
      let captured: ReturnType<typeof useAuth>['authedFetch'] | null = null;
      function Capture() {
        const { authedFetch, offline } = useAuth();
        if (offline) captured ??= authedFetch;
        return null;
      }
      render(<AuthProvider><Probe /><Capture /></AuthProvider>);
      await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('offline'));

      const api = stubApi({ '/auth/refresh': reply(200, session('tok2')), '/me/locale': reply(200, {}) });
      window.dispatchEvent(new Event('online'));
      await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('online'));
      await captured!('/me/locale');
      // The reconnect's refresh only: the stale callback must see that offline mode has ended.
      expect(callsTo(api, '/auth/refresh')).toHaveLength(1);
    });
  });

  describe('final review I2: a refusal of a token the provider has since replaced', () => {
    function RaceProbe() {
      const { session: s, notice, authedFetch, acceptSession } = useAuth();
      return (
        <div>
          <p data-testid="state">{s ? `in:${s.accessToken}` : 'out'}</p>
          <p data-testid="flag">{s?.user.mustChangePassword ? 'flagged' : 'clear'}</p>
          <p data-testid="notice">{notice ?? 'none'}</p>
          <button onClick={() => void authedFetch('/held')
            .then(() => { held = 'ok'; })
            .catch((e: { code?: string }) => { held = `err:${e.code ?? '?'}`; })}>hold</button>
          <button onClick={() => acceptSession({ ...session('tok2'), company: { ...session('tok2').company, timezone: 'Africa/Nairobi' } })}>changed</button>
        </div>
      );
    }
    let held = 'pending';

    for (const code of ['SESSION_REPLACED', 'PASSWORD_CHANGE_REQUIRED'] as const) {
      it(`keeps the new session after a change-password when the held call answers ${code}, and replays it once with the new token`, async () => {
        held = 'pending';
        const first = deferred<Reply>();
        let n = 0;
        const flagged = { ...session('tok1'), user: { ...session('tok1').user, mustChangePassword: code === 'PASSWORD_CHANGE_REQUIRED' } };
        const api = stubApi({
          '/auth/login': reply(200, flagged),
          '/held': () => (n++ === 0 ? first.promise : reply(200, {})),
        });
        render(<AuthProvider><Probe /><RaceProbe /></AuthProvider>);
        await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('out'));
        await userEvent.click(screen.getByText('login'));
        await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('in:tok1'));

        await userEvent.click(screen.getByText('hold'));
        await waitFor(() => expect(callsTo(api, '/held')).toHaveLength(1));
        // The change-password answer is accepted while the call made with tok1 is still in flight.
        await userEvent.click(screen.getByText('changed'));
        await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('in:tok2'));

        first.resolve(reply(code === 'SESSION_REPLACED' ? 401 : 403, { code }));
        await waitFor(() => expect(callsTo(api, '/held')).toHaveLength(2));
        await waitFor(() => expect(held).toBe('ok'));
        expect((callsTo(api, '/held')[1]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok2' });
        expect(screen.getAllByTestId('state')[0]).toHaveTextContent('in:tok2');
        expect(screen.getAllByTestId('notice')[0]).toHaveTextContent('none');
        expect(screen.getByTestId('flag')).toHaveTextContent('clear');
        // No refresh beyond the boot attempt.
        expect(callsTo(api, '/auth/refresh')).toHaveLength(1);
        expect(await readSnapshot()).not.toBeNull();
      });
    }

    for (const outcome of ['a 500', 'a stale session'] as const) {
      it(`keeps the new session when the refresh of an expired call answers ${outcome} after a change-password`, async () => {
        held = 'pending';
        const refresh = deferred<Reply>();
        let boot = true;
        let n = 0;
        const api = stubApi({
          '/auth/login': reply(200, session('tok1')),
          '/auth/refresh': () => {
            if (boot) { boot = false; return reply(401, { code: 'UNAUTHENTICATED' }); }
            return refresh.promise;
          },
          '/held': () => (n++ === 0 ? reply(401, { code: 'UNAUTHENTICATED' }) : reply(200, {})),
        });
        render(<AuthProvider><Probe /><RaceProbe /></AuthProvider>);
        await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('out'));
        await userEvent.click(screen.getByText('login'));
        await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('in:tok1'));

        await userEvent.click(screen.getByText('hold'));
        // The call expired and its refresh is out when the change-password answer is accepted.
        await waitFor(() => expect(callsTo(api, '/auth/refresh')).toHaveLength(2));
        await userEvent.click(screen.getByText('changed'));
        await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('in:tok2'));

        refresh.resolve(outcome === 'a 500' ? reply(500, { code: 'INTERNAL' }) : reply(200, session('stale')));
        await waitFor(() => expect(held).toBe('ok'));
        expect((callsTo(api, '/held')[1]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok2' });
        expect(screen.getAllByTestId('state')[0]).toHaveTextContent('in:tok2');
        expect(screen.getAllByTestId('notice')[0]).toHaveTextContent('none');
      });
    }

    it('control: the same refusal with no newer session still signs out', async () => {
      held = 'pending';
      stubApi({ '/auth/login': reply(200, session('tok1')), '/held': reply(401, { code: 'SESSION_REPLACED' }) });
      render(<AuthProvider><Probe /><RaceProbe /></AuthProvider>);
      await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('out'));
      await userEvent.click(screen.getByText('login'));
      await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('in:tok1'));
      await userEvent.click(screen.getByText('hold'));
      await waitFor(() => expect(screen.getAllByTestId('state')[0]).toHaveTextContent('out'));
      expect(held).toBe('err:SESSION_REPLACED');
    });
  });
});
