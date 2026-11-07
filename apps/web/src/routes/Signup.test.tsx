import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { Signup } from './Signup';

function renderSignup() {
  return render(
    <MemoryRouter>
      <AuthProvider><Signup /></AuthProvider>
    </MemoryRouter>,
  );
}

async function fillValid(password = 'correct horse battery', email = 'saif@example.com') {
  await userEvent.type(screen.getByLabelText('Company name'), 'Nairobi Contractors');
  await userEvent.type(screen.getByLabelText('Your name'), 'Saif');
  await userEvent.type(screen.getByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
}

describe('Signup', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the Arabic heading by default', async () => {
    renderSignup();
    expect(await screen.findByRole('heading', { name: 'أنشئ حساب شركتك' })).toBeInTheDocument();
  });

  it('renders the English heading after switching language', async () => {
    await setLocale('en');
    renderSignup();
    expect(await screen.findByRole('heading', { name: 'Create your company account' })).toBeInTheDocument();
  });

  it('submits the form and calls the signup endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, status: 201,
      json: async () => ({ accessToken: 't', user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'ar', homeProjectId: null }, company: { id: 'c', name: 'X', defaultLocale: 'ar' } }),
      headers: new Headers(),
    });
    vi.stubGlobal('fetch', fetchMock);
    await setLocale('en');
    renderSignup();

    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/auth/signup');
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ companyName: 'Nairobi Contractors', email: 'saif@example.com' });
  });

  it('sends the language the user is looking at as their locale', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false, status: 409, json: async () => ({ code: 'EMAIL_TAKEN' }), headers: new Headers(),
    });
    vi.stubGlobal('fetch', fetchMock);
    await setLocale('en');
    renderSignup();

    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string) as { locale: string };
    // Otherwise the server default (Arabic) would flip an English user back on signup.
    expect(body.locale).toBe('en');
  });

  it('shows a translated error for a taken email', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 409, json: async () => ({ code: 'EMAIL_TAKEN' }), headers: new Headers(),
    }));
    await setLocale('en');
    renderSignup();

    await fillValid('correct horse battery', 'taken@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That email is already registered.');
  });

  it('falls back to the generic message for a code the catalogue does not know', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 500, json: async () => ({ code: 'SOMETHING_NEW' }), headers: new Headers(),
    }));
    await setLocale('en');
    renderSignup();

    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
  });

  it('validates client-side before calling the API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await setLocale('en');
    renderSignup();

    await fillValid('short');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    // Same zod schema as the API, so an obviously bad password costs no round trip.
    await waitFor(() => expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the email field LTR inside the Arabic page', async () => {
    renderSignup();
    expect(await screen.findByLabelText('البريد الإلكتروني')).toHaveAttribute('dir', 'ltr');
  });
});
