import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { Login } from './Login';

function renderLogin() {
  return render(
    <MemoryRouter>
      <AuthProvider><Login /></AuthProvider>
    </MemoryRouter>,
  );
}

const okSession = {
  accessToken: 'secret-access-token',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en' },
};

const reply = (status: number, body: unknown) => ({
  ok: status < 400, status, json: async () => body, headers: new Headers(),
});

describe('Login', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the Arabic heading by default', async () => {
    renderLogin();
    expect(await screen.findByRole('heading', { name: 'تسجيل الدخول', level: 1 })).toBeInTheDocument();
  });

  it('renders the English heading after switching language', async () => {
    await setLocale('en');
    renderLogin();
    expect(await screen.findByRole('heading', { name: 'Log in', level: 1 })).toBeInTheDocument();
  });

  it('posts the credentials with a persisted device id to the login endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, okSession));
    vi.stubGlobal('fetch', fetchMock);
    await setLocale('en');
    renderLogin();

    await userEvent.type(screen.getByLabelText('Email or phone'), '  Saif@Example.com ');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/auth/login');
    const body = JSON.parse((init as RequestInit).body as string) as Record<string, string>;
    // Normalised by the shared schema, and bound to this install.
    expect(body).toMatchObject({ identifier: 'saif@example.com', password: 'correct horse battery' });
    expect(body['deviceId']).toBeTruthy();
    expect(localStorage.getItem('raseed.deviceId')).toBe(body['deviceId']);
  });

  it('never puts the access token in localStorage', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply(200, okSession));
    vi.stubGlobal('fetch', fetchMock);
    await setLocale('en');
    renderLogin();

    await userEvent.type(screen.getByLabelText('Email or phone'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Log in' })).not.toBeDisabled());
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-access-token');
  });

  it('shows a translated error for INVALID_CREDENTIALS', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(401, { code: 'INVALID_CREDENTIALS' })));
    await setLocale('en');
    renderLogin();

    await userEvent.type(screen.getByLabelText('Email or phone'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong password here');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect login details.');
  });

  it('shows the Arabic text for the same code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(401, { code: 'INVALID_CREDENTIALS' })));
    renderLogin();

    await userEvent.type(screen.getByLabelText('البريد الإلكتروني أو الهاتف'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'wrong password here');
    await userEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/Incorrect/);
    expect(alert.textContent?.length).toBeGreaterThan(3);
  });

  it('validates client-side and does not call the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await setLocale('en');
    renderLogin();

    await userEvent.type(screen.getByLabelText('Email or phone'), 'sa');
    await userEvent.type(screen.getByLabelText('Password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(screen.getByLabelText('Email or phone')).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('explains that the account was opened on another device', async () => {
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: null, loading: false, notice: 'SESSION_REPLACED',
      signup: vi.fn(), login: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(),
    });
    renderLogin();
    expect(await screen.findByRole('alert')).toHaveTextContent('This account was opened on another device.');
  });
});
