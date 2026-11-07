import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '../i18n';
import { AuthProvider, useAuth } from './AuthProvider';

const session = {
  accessToken: 'tok',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en' },
};

function Probe() {
  const { session: s, notice, login, authedFetch } = useAuth();
  return (
    <div>
      <p data-testid="state">{s ? 'in' : 'out'}</p>
      <p data-testid="notice">{notice ?? 'none'}</p>
      <button onClick={() => void login({ identifier: 'a@b.co', password: 'correct horse battery' })}>login</button>
      <button onClick={() => void authedFetch('/me/locale', { method: 'PATCH' }).catch(() => undefined)}>act</button>
    </div>
  );
}

const reply = (status: number, body: unknown) => ({
  ok: status < 400, status, json: async () => body, headers: new Headers(),
});

describe('AuthProvider', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('treats SESSION_REPLACED as an expected sign-out, not a generic error', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply(200, session))
      .mockResolvedValueOnce(reply(401, { code: 'SESSION_REPLACED' }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AuthProvider><Probe /></AuthProvider>);

    await userEvent.click(screen.getByText('login'));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in'));

    await userEvent.click(screen.getByText('act'));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('out'));
    expect(screen.getByTestId('notice')).toHaveTextContent('SESSION_REPLACED');
    // The stale token went out as a bearer header, from React state.
    expect((fetchMock.mock.calls[1]![1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer tok' });
  });

  it('keeps the session on other API errors', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply(200, session))
      .mockResolvedValueOnce(reply(500, { code: 'INTERNAL' }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AuthProvider><Probe /></AuthProvider>);

    await userEvent.click(screen.getByText('login'));
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('in'));
    await userEvent.click(screen.getByText('act'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('state')).toHaveTextContent('in');
    expect(screen.getByTestId('notice')).toHaveTextContent('none');
  });
});
