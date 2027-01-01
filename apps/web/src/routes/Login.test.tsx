import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import enErrors from '../locales/en/errors.json';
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

  it('both fields are required, which needs no mark: the form has no optional one (M33)', async () => {
    stubApi();
    await setLocale('en');
    renderLogin();
    const identifier = await screen.findByLabelText('Email or phone');
    expect(identifier).toHaveAttribute('aria-required', 'true');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-required', 'true');
    expect(screen.queryByText('(required)')).toBeNull();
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
    expect(await screen.findByRole('link', { name: 'Raseed Stock' })).toHaveAttribute('href', '/');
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

  it('M14-c: sends a phone typed with spaces as E.164, and sends a short password rather than refusing it', async () => {
    const api = stubApi({ '/auth/login': okSession });
    await setLocale('en');
    renderLogin();

    await userEvent.type(await screen.findByLabelText('Email or phone'), '(+254) 712-345 678');
    await userEvent.type(screen.getByLabelText('Password'), 'old pass');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(callsTo(api, '/auth/login')).toHaveLength(1));
    expect(bodyOf(callsTo(api, '/auth/login')[0])).toMatchObject({ identifier: '+254712345678', password: 'old pass' });
  });

  it('M14-c: typing a phone number brings the hint about the country code, in both languages; an email does not', async () => {
    stubApi();
    await setLocale('en');
    renderLogin();
    // The hint is the field's description (Field wires aria-describedby to it first).
    const hintOf = (field: HTMLElement) => document.getElementById(field.getAttribute('aria-describedby')!.split(' ')[0]!)!;
    const identifier = await screen.findByLabelText('Email or phone');
    await userEvent.type(identifier, '2nd.store@example.com');
    expect(identifier).not.toHaveAttribute('aria-describedby');
    await userEvent.clear(identifier);
    await userEvent.type(identifier, '07');
    expect(hintOf(identifier)).toHaveTextContent('For a phone, start with the country code, for example +254712345678.');
    await setLocale('ar');
    const hint = hintOf(await screen.findByLabelText('البريد الإلكتروني أو الهاتف'));
    expect(hint).toHaveTextContent('للهاتف، ابدأ برمز الدولة، مثل +254712345678.');
    // Review fix: on the RTL page a bare `+254…` displays as `254…+`; the example is an LTR isolate.
    const example = hint.querySelector('bdi');
    expect(example).toHaveAttribute('dir', 'ltr');
    expect(example).toHaveTextContent(/^\+254712345678$/);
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
      'To work offline, open Raseed Stock online and sign in once on this device. After that it opens without a connection too.',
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

  it('a busy server says so, without the message about working offline (D-243)', async () => {
    stubApi({ '/auth/login': reply(503, { code: 'SERVER_BUSY' }) });
    await setLocale('en');
    renderLogin();
    await userEvent.type(await screen.findByLabelText('Email or phone'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is busy. Wait a moment, then try again.');
    expect(screen.queryByTestId('login-offline-first-use')).toBeNull();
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

    expect(await screen.findByRole('alert')).toHaveTextContent('The email, phone number or password isn\'t right. Check them and try again.');
  });

  it('shows the Arabic text for the same code, not the generic error', async () => {
    stubApi({ '/auth/login': reply(401, { code: 'INVALID_CREDENTIALS' }) });
    await setLocale('ar');
    renderLogin();

    await userEvent.type(await screen.findByLabelText('البريد الإلكتروني أو الهاتف'), 'saif@example.com');
    await userEvent.type(screen.getByLabelText('كلمة المرور'), 'wrong password here');
    await userEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('البريد الإلكتروني أو رقم الهاتف أو كلمة المرور غير صحيح.');
    expect(alert).not.toHaveTextContent('حدث خطأ ما');
  });

  it('validates client-side, shows the message and does not call the API', async () => {
    const api = stubApi();
    await setLocale('en');
    renderLogin();

    // audit-08 item 2: the login password is only compared, so only an empty one is refused here (not a short one).
    await userEvent.type(await screen.findByLabelText('Email or phone'), 'sa');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(screen.getByLabelText('Email or phone')).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter your email or phone number.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    // The first field with a problem takes the focus.
    expect(screen.getByLabelText('Email or phone')).toHaveFocus();
    expect(callsTo(api, '/auth/login')).toHaveLength(0);
  });

  it('does not force an email keyboard on a field that also takes a phone number', async () => {
    stubApi();
    await setLocale('ar');
    renderLogin();
    expect(await screen.findByLabelText('البريد الإلكتروني أو الهاتف')).not.toHaveAttribute('inputmode', 'email');
  });

  it.each([
    ['SESSION_REPLACED', 'This account was opened on another device. Sign in again to use it here.'],
    ['ACCOUNT_INACTIVE', 'This account has been deactivated. Contact your manager.'],
    ['UNAUTHENTICATED', 'Please log in to continue.'],
  ] as const)('explains why the user was signed out (%s)', async (notice, text) => {
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: null, loading: false, restoring: false, offline: false, notice,
      signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    });
    renderLogin();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });

  it('sends a signed-in user to the dashboard', async () => {
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: { accessToken: 't', user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null }, company: { id: 'c', name: 'X', defaultLocale: 'en' } },
      loading: false, restoring: false, offline: false, notice: null,
      signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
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
      signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    });
    renderLogin();
    expect(await screen.findByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument();
  });

  describe('two-step sign-in (M14, O1, D-110)', () => {
    const MFA_TOKEN = 'mfa-challenge-token';
    const challenge = reply(401, { code: 'MFA_REQUIRED', details: { mfaToken: MFA_TOKEN } });

    function renderRoutes() {
      return render(
        <MemoryRouter initialEntries={['/login']}>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/" element={<p>home</p>} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>,
      );
    }

    async function passwordStep() {
      await userEvent.type(await screen.findByLabelText('Email or phone'), 'saif@example.com');
      await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
      await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    }

    function storageText(): string {
      return JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + window.location.href;
    }

    it('a 401 MFA_REQUIRED asks for the code (no refresh, no sign-out), then the code signs in', async () => {
      const api = stubApi({ '/auth/login': challenge, '/auth/mfa/verify': okSession });
      await setLocale('en');
      renderRoutes();
      await passwordStep();

      const code = await screen.findByLabelText('Authentication code');
      expect(screen.getByRole('heading', { level: 1, name: 'Two-step sign-in' })).toBeInTheDocument();
      expect(code).toHaveAttribute('inputmode', 'numeric');
      expect(code).toHaveAttribute('autocomplete', 'one-time-code');
      // The password step's 401 is not an expired token: only the boot refresh was ever called.
      expect(callsTo(api, '/auth/refresh')).toHaveLength(1);
      expect(storageText()).not.toContain(MFA_TOKEN);

      await userEvent.type(code, '123 456');
      await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
      expect(await screen.findByText('home')).toBeInTheDocument();
      expect(bodyOf(callsTo(api, '/auth/mfa/verify')[0])).toEqual({ mfaToken: MFA_TOKEN, code: '123456' });
      expect(storageText()).not.toContain('secret-access-token');
    });

    it('a recovery code signs in after saying how many are left, warning when few are', async () => {
      const api = stubApi({
        '/auth/login': challenge,
        '/auth/mfa/verify': reply(200, { ...(await okSession.json() as object), recoveryCodesRemaining: 2 }),
      });
      await setLocale('en');
      renderRoutes();
      await passwordStep();

      await userEvent.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
      await userEvent.type(screen.getByLabelText('Recovery code'), 'ABCDE-12345');
      await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

      expect(await screen.findByRole('heading', { level: 1, name: 'Signed in with a recovery code' })).toBeInTheDocument();
      expect(screen.getByText('That code is now spent. 2 recovery codes are left.')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('Only a few recovery codes are left.');
      expect(bodyOf(callsTo(api, '/auth/mfa/verify')[0])).toEqual({ mfaToken: MFA_TOKEN, recoveryCode: 'ABCDE-12345' });
      expect(screen.queryByText('home')).toBeNull();

      await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
      expect(await screen.findByText('home')).toBeInTheDocument();
    });

    it('a recovery code with plenty left shows no warning', async () => {
      stubApi({
        '/auth/login': challenge,
        '/auth/mfa/verify': reply(200, { ...(await okSession.json() as object), recoveryCodesRemaining: 9 }),
      });
      await setLocale('en');
      renderRoutes();
      await passwordStep();
      await userEvent.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
      await userEvent.type(screen.getByLabelText('Recovery code'), 'ABCDE-12345');
      await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
      expect(await screen.findByText('That code is now spent. 9 recovery codes are left.')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('a wrong code stays on the step, says so and clears the field', async () => {
      stubApi({ '/auth/login': challenge, '/auth/mfa/verify': reply(401, { code: 'MFA_INVALID_CODE' }) });
      await setLocale('en');
      renderRoutes();
      await passwordStep();
      const code = await screen.findByLabelText('Authentication code');
      await userEvent.type(code, '000000');
      await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.MFA_INVALID_CODE);
      expect(screen.getByLabelText('Authentication code')).toHaveValue('');
    });

    it('a throttled step (RATE_LIMITED) stays on the step with the message', async () => {
      stubApi({ '/auth/login': challenge, '/auth/mfa/verify': reply(429, { code: 'RATE_LIMITED' }) });
      await setLocale('en');
      renderRoutes();
      await passwordStep();
      await userEvent.type(await screen.findByLabelText('Authentication code'), '000000');
      await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.RATE_LIMITED);
      expect(screen.getByLabelText('Authentication code')).toBeInTheDocument();
    });

    it('an expired or spent challenge (MFA_TOKEN_INVALID) goes back to the password step and says why', async () => {
      stubApi({ '/auth/login': challenge, '/auth/mfa/verify': reply(401, { code: 'MFA_TOKEN_INVALID' }) });
      await setLocale('en');
      renderRoutes();
      await passwordStep();
      await userEvent.type(await screen.findByLabelText('Authentication code'), '123456');
      await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.MFA_TOKEN_INVALID);
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      expect(screen.getByLabelText('Email or phone')).toHaveValue('saif@example.com');
      expect(screen.queryByLabelText('Authentication code')).toBeNull();
    });

    it('"Back to sign-in" returns to the password step', async () => {
      stubApi({ '/auth/login': challenge });
      await setLocale('en');
      renderRoutes();
      await passwordStep();
      await userEvent.click(await screen.findByRole('button', { name: 'Back to sign-in' }));
      expect(await screen.findByLabelText('Password')).toHaveValue('');
      expect(screen.queryByRole('alert')).toBeNull();
      // The identifier is kept; only the password is typed again.
      expect(screen.getByLabelText('Email or phone')).toHaveValue('saif@example.com');
    });

    it('a malformed code is refused on the device', async () => {
      const api = stubApi({ '/auth/login': challenge });
      await setLocale('en');
      renderRoutes();
      await passwordStep();
      await userEvent.type(await screen.findByLabelText('Authentication code'), '12');
      await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
      await waitFor(() => expect(screen.getByLabelText('Authentication code')).toHaveAttribute('aria-invalid', 'true'));
      expect(callsTo(api, '/auth/mfa/verify')).toHaveLength(0);
    });

    it('renders the code step in Arabic', async () => {
      stubApi({ '/auth/login': challenge });
      await setLocale('ar');
      renderRoutes();
      await userEvent.type(await screen.findByLabelText('البريد الإلكتروني أو الهاتف'), 'saif@example.com');
      await userEvent.type(screen.getByLabelText('كلمة المرور'), 'correct horse battery');
      await userEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));
      expect(await screen.findByRole('heading', { level: 1, name: 'تسجيل الدخول بخطوتين' })).toBeInTheDocument();
      expect(screen.getByLabelText('رمز التحقق')).toHaveAttribute('dir', 'ltr');
    });
  });
});
