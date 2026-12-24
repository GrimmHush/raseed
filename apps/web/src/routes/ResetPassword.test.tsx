import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { Login } from './Login';
import { ResetPassword } from './ResetPassword';

const TOKEN = 'tok_0123456789abcdefghijklmnop';

function renderPage(url = `/reset-password?token=${TOKEN}`) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AuthProvider>
        <Routes>
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<p>home</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

async function fill(newPw: string, confirm: string) {
  await userEvent.type(await screen.findByLabelText('New password'), newPw);
  await userEvent.type(screen.getByLabelText('Confirm new password'), confirm);
  await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
}

const OWNER = {
  accessToken: 'tok1',
  user: { id: 'u', name: 'Olivia Owner', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
};

describe('ResetPassword', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('an invite link (M27): "Set your password", and the same token sent', async () => {
    const api = stubApi({ '/auth/reset-password': reply(204) });
    renderPage(`/reset-password?token=${TOKEN}&invite=1`);
    expect(await screen.findByRole('heading', { name: 'Set your password' })).toBeInTheDocument();
    await fill('a brand new password', 'a brand new password');
    expect(await screen.findByText('Your password is set. Log in with it.')).toBeInTheDocument();
    expect(bodyOf(callsTo(api, '/auth/reset-password')[0])).toEqual({ token: TOKEN, newPassword: 'a brand new password' });
  });

  it('uses new-password autocomplete on both fields', async () => {
    stubApi();
    renderPage();
    expect(await screen.findByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText('Confirm new password')).toHaveAttribute('autocomplete', 'new-password');
  });

  it('sends the token and new password, then shows success with a login link', async () => {
    const api = stubApi({ '/auth/reset-password': reply(204) });
    renderPage();
    await fill('a brand new password', 'a brand new password');

    expect(await screen.findByText('Your password was changed. Log in with the new one.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(bodyOf(callsTo(api, '/auth/reset-password')[0])).toEqual({ token: TOKEN, newPassword: 'a brand new password' });
  });

  it("an invite opened in the owner's browser says who is signed in, signs them out and lands on the login form (D-212)", async () => {
    const api = stubApi({ '/auth/refresh': reply(200, OWNER), '/auth/reset-password': reply(204), '/auth/logout': reply(204) });
    renderPage(`/reset-password?token=${TOKEN}&invite=1`);
    await fill('a brand new password', 'a brand new password');

    expect(await screen.findByText(/still logged in as/)).toHaveTextContent('Olivia Owner');
    // "Log in" would send this browser home, into the owner's account.
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(callsTo(api, '/auth/logout')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Log out and continue' }));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(callsTo(api, '/auth/logout')).toHaveLength(1);
    expect(screen.queryByText('home')).not.toBeInTheDocument();
  });

  it('a link for the signed-in user themselves (their session is already dead) does not blame another device (D-212)', async () => {
    const api = stubApi({
      '/auth/refresh': reply(200, OWNER),
      '/auth/reset-password': reply(204),
      '/auth/logout': reply(401, { code: 'SESSION_REPLACED' }),
    });
    renderPage();
    await fill('a brand new password', 'a brand new password');
    await userEvent.click(await screen.findByRole('button', { name: 'Log out and continue' }));

    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(callsTo(api, '/auth/logout')).toHaveLength(1);
    expect(screen.queryByText(/opened on another device/)).not.toBeInTheDocument();
  });

  it('does not call the API when the two passwords differ', async () => {
    const api = stubApi();
    renderPage();
    await fill('a brand new password', 'a different password');
    expect(await screen.findByText('The two passwords do not match.')).toBeInTheDocument();
    expect(callsTo(api, '/auth/reset-password')).toHaveLength(0);
  });

  it('does not call the API for a too-short password', async () => {
    const api = stubApi();
    renderPage();
    await fill('short', 'short');
    await waitFor(() => expect(screen.getByLabelText('New password')).toHaveAttribute('aria-invalid', 'true'));
    expect(callsTo(api, '/auth/reset-password')).toHaveLength(0);
  });

  it('answers a dead link with a way to ask for a new one', async () => {
    stubApi({ '/auth/reset-password': reply(400, { code: 'RESET_LINK_INVALID' }) });
    renderPage();
    await fill('a brand new password', 'a brand new password');
    expect(await screen.findByText('This link has expired or was already used.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ask for a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  it('shows the Arabic dead-link text', async () => {
    stubApi({ '/auth/reset-password': reply(400, { code: 'RESET_LINK_INVALID' }) });
    await setLocale('ar');
    renderPage();
    await userEvent.type(await screen.findByLabelText('كلمة المرور الجديدة'), 'a brand new password');
    await userEvent.type(screen.getByLabelText('تأكيد كلمة المرور الجديدة'), 'a brand new password');
    await userEvent.click(screen.getByRole('button', { name: 'تعيين كلمة المرور' }));
    expect(await screen.findByText('انتهت صلاحية الرابط أو استُخدم')).toBeInTheDocument();
  });

  it('treats a missing token as a dead link without calling the API', async () => {
    const api = stubApi();
    renderPage('/reset-password');
    expect(await screen.findByText('This link has expired or was already used.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ask for a new link' })).toHaveAttribute('href', '/forgot-password');
    expect(callsTo(api, '/auth/reset-password')).toHaveLength(0);
  });
});
