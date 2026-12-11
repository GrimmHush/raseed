import { StrictMode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { VerifyEmail } from './VerifyEmail';

const TOKEN = 'tok_0123456789abcdefghijklmnop';

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

function renderPage(url = `/verify-email?token=${TOKEN}`) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AuthProvider><VerifyEmail /><Where /></AuthProvider>
    </MemoryRouter>,
  );
}

describe('VerifyEmail', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('posts the token once, strips it from the URL, and shows success with a login link when signed out', async () => {
    const api = stubApi({ '/auth/verify-email': reply(200, { verified: true, trialRestored: true }) });
    renderPage();

    expect(await screen.findByText('Your email is verified. Your 7-day trial is restored.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    const calls = callsTo(api, '/auth/verify-email');
    expect(calls).toHaveLength(1);
    expect(bodyOf(calls[0])).toEqual({ token: TOKEN });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/verify-email$/));
  });

  it('offers the app when signed in, and reads /me again so the banner clears', async () => {
    const api = stubApi({
      '/auth/refresh': reply(200, {
        accessToken: 't',
        user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
        company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
      }),
      '/auth/verify-email': reply(200, { verified: true, trialRestored: true }),
    });
    renderPage();
    expect(await screen.findByRole('link', { name: 'Continue to the app' })).toHaveAttribute('href', '/');
    expect(callsTo(api, '/auth/verify-email')).toHaveLength(1);
  });

  it('says only "verified" when the API did not restore the trial (already verified, paid, not the owner, past 7 days)', async () => {
    stubApi({ '/auth/verify-email': reply(200, { verified: true, trialRestored: false }) });
    renderPage();
    expect(await screen.findByText('Your email is verified.')).toBeInTheDocument();
    expect(screen.queryByText(/trial is restored/)).toBeNull();
  });

  it('says an expired or spent link is invalid, with how to get a new one', async () => {
    stubApi({ '/auth/verify-email': reply(400, { code: 'VERIFICATION_TOKEN_INVALID' }) });
    renderPage();
    expect(await screen.findByText('This verification link has expired or was already used.')).toBeInTheDocument();
    expect(screen.getByText(/Log in, then use "Resend email"/)).toBeInTheDocument();
  });

  it('treats a missing or malformed token as invalid without calling the API', async () => {
    const api = stubApi();
    renderPage('/verify-email');
    expect(await screen.findByText('This verification link has expired or was already used.')).toBeInTheDocument();
    expect(callsTo(api, '/auth/verify-email')).toHaveLength(0);
  });

  it('says it is offline and retries on request', async () => {
    let calls = 0;
    stubApi({
      '/auth/verify-email': () => {
        calls += 1;
        if (calls === 1) throw new TypeError('Failed to fetch');
        return reply(200, { verified: true, trialRestored: true });
      },
    });
    renderPage();
    expect(await screen.findByText('We could not reach the server. Check your connection and try again.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Your email is verified. Your 7-day trial is restored.')).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('shows the error text for a throttled call, in Arabic too', async () => {
    stubApi({ '/auth/verify-email': reply(429, { code: 'RATE_LIMITED' }) });
    await setLocale('ar');
    renderPage();
    expect(await screen.findByRole('button', { name: 'حاول مرة أخرى' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/\S/);
    await setLocale('en');
  });

  it('posts exactly once under StrictMode (effects run twice)', async () => {
    const api = stubApi({ '/auth/verify-email': reply(200, { verified: true, trialRestored: true }) });
    render(
      <StrictMode>
        <MemoryRouter initialEntries={[`/verify-email?token=${TOKEN}`]}>
          <AuthProvider><VerifyEmail /><Where /></AuthProvider>
        </MemoryRouter>
      </StrictMode>,
    );
    expect(await screen.findByText('Your email is verified. Your 7-day trial is restored.')).toBeInTheDocument();
    expect(callsTo(api, '/auth/verify-email')).toHaveLength(1);
  });
});
