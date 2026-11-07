import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { AuthProvider, useAuth } from './AuthProvider';

const session = (token: string, locale: 'en' | 'ar' = 'en') => ({
  accessToken: token,
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale, homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: locale },
});

function Probe() {
  const { session: s, notice, restoring, login, logout, authedFetch } = useAuth();
  return (
    <div>
      <p data-testid="state">{restoring ? 'restoring' : s ? `in:${s.accessToken}` : 'out'}</p>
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
});
