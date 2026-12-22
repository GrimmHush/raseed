import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { ResetPassword } from './ResetPassword';

const TOKEN = 'tok_0123456789abcdefghijklmnop';

function renderPage(url = `/reset-password?token=${TOKEN}`) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <AuthProvider><ResetPassword /></AuthProvider>
    </MemoryRouter>,
  );
}

async function fill(newPw: string, confirm: string) {
  await userEvent.type(await screen.findByLabelText('New password'), newPw);
  await userEvent.type(screen.getByLabelText('Confirm new password'), confirm);
  await userEvent.click(screen.getByRole('button', { name: 'Set new password' }));
}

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
