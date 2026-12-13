import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { Login } from './Login';

function renderLogin() {
  return render(
    <MemoryRouter>
      <AuthProvider><Login /></AuthProvider>
    </MemoryRouter>,
  );
}

const okSession = reply(200, {
  accessToken: 'secret-access-token',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en' },
});

describe('Login', () => {
  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('raseed.locale', 'ar'); // written Arabic-first; the product default is English
    await initI18n();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the Arabic heading when Arabic is chosen', async () => {
    stubApi();
    await setLocale('ar');
    renderLogin();
    expect(await screen.findByRole('heading', { name: 'تسجيل الدخول', level: 1 })).toBeInTheDocument();
  });

  it('renders the English heading after switching language', async () => {
    stubApi();
    await setLocale('en');
    renderLogin();
    expect(await screen.findByRole('heading', { name: 'Log in', level: 1 })).toBeInTheDocument();
  });

  it('links to the forgot-password page', async () => {
    stubApi();
    await setLocale('en');
    renderLogin();
    expect(await screen.findByRole('link', { name: 'Forgot your password?' })).toHaveAttribute('href', '/forgot-password');
  });

  it('links the logo back to the landing page', async () => {
    stubApi();
    await setLocale('en');
    renderLogin();
    expect(await screen.findByRole('link', { name: 'Raseed' })).toHaveAttribute('href', '/');
  });

  it('posts the credentials with a persisted device id to the login endpoint', async () => {
    const api = stubApi({ '/auth/login': okSession });
    await setLocale('en');
    renderLogin();

    await userEvent.type(await screen.findByLabelText('Email or phone'), '  Saif@Example.com ');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(callsTo(api, '/auth/login')).toHaveLength(1));
    const body = bodyOf(callsTo(api, '/auth/login')[0]);
    // Normalised by the shared schema, and bound to this install.
    expect(body).toMatchObject({ identifier: 'saif@example.com', password: 'correct horse battery' });
    expect(body['deviceId']).toBeTruthy();
    expect(localStorage.getItem('raseed.deviceId')).toBe(body['deviceId']);
  });

  it('never puts the access token in localStorage', async () => {
    const api = stubApi({ '/auth/login': okSession });
    await setLocale('en');
    renderLogin();

    await userEvent.type(await screen.findByLabelText('Email or phone'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(callsTo(api, '/auth/login')).toHaveLength(1));
    // A signed-in Login redirects away, so settling means the form is gone.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument());
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-access-token');
  });

  it('an offline sign-in failure explains the app must be opened online once on this device', async () => {
    stubApi({ '/auth/login': () => Promise.reject(new TypeError('Failed to fetch')) });
    await setLocale('en');
    renderLogin();
    await userEvent.type(await screen.findByLabelText('Email or phone'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('No connection. Check your network and try again.')).toBeInTheDocument();
    expect(screen.getByTestId('login-offline-first-use')).toHaveTextContent(
      'To work offline, open Raseed online and sign in once on this device. After that it opens without a connection too.',
    );
  });

  it.each([502, 503, 504])('a %i from the proxy (the API down) shows the open-online-once message too (final review I3)', async (status) => {
    stubApi({ '/auth/login': reply(status, {}) });
    await setLocale('en');
    renderLogin();
    await userEvent.type(await screen.findByLabelText('Email or phone'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByRole('alert');
    expect(screen.getByTestId('login-offline-first-use')).toBeInTheDocument();
  });

  it('a refused sign-in does not show the open-online-once message', async () => {
    stubApi({ '/auth/login': reply(401, { code: 'INVALID_CREDENTIALS' }) });
    await setLocale('en');
    renderLogin();
    await userEvent.type(await screen.findByLabelText('Email or phone'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    await screen.findByRole('alert');
    expect(screen.queryByTestId('login-offline-first-use')).toBeNull();
  });

  it('shows a translated error for INVALID_CREDENTIALS', async () => {
    stubApi({ '/auth/login': reply(401, { code: 'INVALID_CREDENTIALS' }) });
    await setLocale('en');
    renderLogin();

    await userEvent.type(await screen.findByLabelText('Email or phone'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong password here');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect login details.');
  });

  it('shows the Arabic text for the same code, not the generic error', async () => {
    stubApi({ '/auth/login': reply(401, { code: 'INVALID_CREDENTIALS' }) });
    await setLocale('ar');
    renderLogin();

    await userEvent.type(await screen.findByLabelText('البريد الإلكتروني أو الهاتف'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'wrong password here');
    await userEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('بيانات الدخول غير صحيحة.');
    expect(alert).not.toHaveTextContent('حدث خطأ ما');
  });

  it('validates client-side, shows the message and does not call the API', async () => {
    const api = stubApi();
    await setLocale('en');
    renderLogin();

    await userEvent.type(await screen.findByLabelText('Email or phone'), 'sa');
    await userEvent.type(screen.getByLabelText('Password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(screen.getByLabelText('Email or phone')).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByText('Please check the highlighted fields.')).toHaveLength(2);
    expect(callsTo(api, '/auth/login')).toHaveLength(0);
  });

  it('does not force an email keyboard on a field that also takes a phone number', async () => {
    stubApi();
    await setLocale('ar');
    renderLogin();
    expect(await screen.findByLabelText('البريد الإلكتروني أو الهاتف')).not.toHaveAttribute('inputmode', 'email');
  });

  it.each([
    ['SESSION_REPLACED', 'This account was opened on another device.'],
    ['ACCOUNT_INACTIVE', 'This account has been deactivated. Contact your manager.'],
    ['UNAUTHENTICATED', 'Please log in to continue.'],
  ] as const)('explains why the user was signed out (%s)', async (notice, text) => {
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: null, loading: false, restoring: false, offline: false, notice,
      signup: vi.fn(), login: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    });
    renderLogin();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('sends a signed-in user to the dashboard', async () => {
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: { accessToken: 't', user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null }, company: { id: 'c', name: 'X', defaultLocale: 'en' } },
      loading: false, restoring: false, offline: false, notice: null,
      signup: vi.fn(), login: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    } as unknown as ReturnType<typeof auth.useAuth>);
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<p>home</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('home')).toBeInTheDocument();
  });

  it('shows the splash, not the form, while the session restores', async () => {
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: null, loading: false, restoring: true, offline: false, notice: null,
      signup: vi.fn(), login: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    });
    renderLogin();
    expect(await screen.findByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
  });
});
