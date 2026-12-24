import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { ForgotPassword } from './ForgotPassword';

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/forgot-password']}>
      <AuthProvider><ForgotPassword /></AuthProvider>
    </MemoryRouter>,
  );
}

describe('ForgotPassword', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('has an LTR email field that autocompletes as email', async () => {
    stubApi();
    await setLocale('en');
    renderPage();
    const email = await screen.findByLabelText('Email');
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(email).toHaveAttribute('autocomplete', 'email');
  });

  it('always shows the same confirmation after submitting', async () => {
    const api = stubApi({ '/auth/forgot-password': reply(202, {}) });
    await setLocale('en');
    renderPage();
    await userEvent.type(await screen.findByLabelText('Email'), ' Saif@Example.com ');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(await screen.findByText(/If an account uses this email, we sent a link\./)).toHaveTextContent(
      "If an account uses this email, we sent a link. No email on your account? Ask your company's administrator to reset your password.",
    );
    expect(bodyOf(callsTo(api, '/auth/forgot-password')[0])).toEqual({ email: 'saif@example.com' });
    expect(screen.getByRole('link', { name: 'Back to log in' })).toHaveAttribute('href', '/login');
  });

  it('shows the Arabic confirmation', async () => {
    stubApi({ '/auth/forgot-password': reply(202, {}) });
    await setLocale('ar');
    renderPage();
    await userEvent.type(await screen.findByLabelText('البريد الإلكتروني'), 'saif@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'إرسال رابط الاستعادة' }));
    expect(await screen.findByText(/إن كان هناك حساب بهذا البريد/)).toBeInTheDocument();
  });

  it('does not call the API for an invalid email', async () => {
    const api = stubApi();
    await setLocale('en');
    renderPage();
    await userEvent.type(await screen.findByLabelText('Email'), 'nope');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    await waitFor(() => expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true'));
    expect(callsTo(api, '/auth/forgot-password')).toHaveLength(0);
  });

  it('shows the error, not the confirmation, when throttled', async () => {
    stubApi({ '/auth/forgot-password': reply(429, { code: 'RATE_LIMITED' }) });
    await setLocale('en');
    renderPage();
    await userEvent.type(await screen.findByLabelText('Email'), 'saif@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries in a short time.');
    expect(screen.queryByText(/we sent a link/)).not.toBeInTheDocument();
  });
});
