import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { LegalVersions } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { Signup } from './Signup';

function renderSignup(legalVersions?: LegalVersions | null) {
  return render(
    <MemoryRouter>
      <AuthProvider>{legalVersions === undefined ? <Signup /> : <Signup legalVersions={legalVersions} />}</AuthProvider>
    </MemoryRouter>,
  );
}

async function fillValid(password = 'correct horse battery', email = 'saif@example.com') {
  await userEvent.type(screen.getByLabelText('Company name'), 'Nairobi Contractors');
  await userEvent.type(screen.getByLabelText('Your name'), 'Saif');
  await userEvent.type(screen.getByLabelText('Email'), email);
  await userEvent.type(screen.getByLabelText('Password'), password);
}

const created = reply(201, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'ar', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'ar' },
});

describe('Signup', () => {
  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem('raseed.locale', 'ar'); // written Arabic-first; the product default is English
    await initI18n();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('renders the Arabic heading by default', async () => {
    stubApi();
    renderSignup();
    expect(await screen.findByRole('heading', { name: 'أنشئ حساب شركتك' })).toBeInTheDocument();
  });

  it('renders the English heading after switching language', async () => {
    stubApi();
    await setLocale('en');
    renderSignup();
    expect(await screen.findByRole('heading', { name: 'Create your company account' })).toBeInTheDocument();
  });

  it('submits the form and calls the signup endpoint', async () => {
    const api = stubApi({ '/auth/signup': created });
    await setLocale('en');
    renderSignup();

    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(1));
    expect(bodyOf(callsTo(api, '/auth/signup')[0])).toMatchObject({ companyName: 'Nairobi Contractors', email: 'saif@example.com' });
  });

  it.each([['en', 'Create account'], ['ar', 'إنشاء الحساب']] as const)(
    'sends the on-screen language (%s) as the new user\'s locale',
    async (locale, submit) => {
      const api = stubApi({ '/auth/signup': reply(409, { code: 'EMAIL_TAKEN' }) });
      await setLocale(locale);
      renderSignup();

      await userEvent.type(screen.getByLabelText(locale === 'en' ? 'Company name' : 'اسم الشركة'), 'Nairobi Contractors');
      await userEvent.type(screen.getByLabelText(locale === 'en' ? 'Your name' : 'اسمك'), 'Saif');
      await userEvent.type(screen.getByLabelText(locale === 'en' ? 'Email' : 'البريد الإلكتروني'), 'saif@example.com');
      await userEvent.type(screen.getByLabelText(locale === 'en' ? 'Password' : 'كلمة المرور'), 'correct horse battery');
      await userEvent.click(screen.getByRole('button', { name: submit }));

      await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(1));
      // Otherwise the server default (Arabic) would flip an English user back on signup.
      expect(bodyOf(callsTo(api, '/auth/signup')[0])['locale']).toBe(locale);
    },
  );

  it('shows a translated error for a taken email', async () => {
    stubApi({ '/auth/signup': reply(409, { code: 'EMAIL_TAKEN' }) });
    await setLocale('en');
    renderSignup();

    await fillValid('correct horse battery', 'taken@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That email is already registered.');
  });

  it('M10 gap 10: shows the breached-password text', async () => {
    stubApi({ '/auth/signup': reply(400, { code: 'PASSWORD_BREACHED' }) });
    await setLocale('en');
    renderSignup();

    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This password has appeared in a known data breach. Choose a different one.');
  });

  it('D-095: shows the throwaway-email text under the email field', async () => {
    stubApi({ '/auth/signup': reply(400, { code: 'DISPOSABLE_EMAIL' }) });
    await setLocale('en');
    renderSignup();

    await fillValid('correct horse battery', 'x@mailinator.com');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    const text = "Temporary email addresses can't be used. Enter an email you will keep.";
    await waitFor(() => expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(text);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('falls back to the generic message for a code the catalogue does not know', async () => {
    stubApi({ '/auth/signup': reply(500, { code: 'SOMETHING_NEW' }) });
    await setLocale('en');
    renderSignup();

    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
  });

  it('validates client-side, shows the message and keeps the password rule visible', async () => {
    const api = stubApi();
    await setLocale('en');
    renderSignup();

    await fillValid('short');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    // Same zod schema as the API, so an obviously bad password costs no round trip.
    await waitFor(() => expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true'));
    expect(callsTo(api, '/auth/signup')).toHaveLength(0);
    expect(screen.getByText('Please check the highlighted fields.')).toBeInTheDocument();
    // The rule must not vanish at the moment the user has broken it.
    expect(screen.getByText('At least 12 characters')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
      'At least 12 characters Please check the highlighted fields.',
    );
  });

  it('asks for an email when none is given, using the EMAIL_REQUIRED text', async () => {
    const api = stubApi();
    await setLocale('en');
    renderSignup();

    await userEvent.type(screen.getByLabelText('Company name'), 'Nairobi Contractors');
    await userEvent.type(screen.getByLabelText('Your name'), 'Saif');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Enter an email address.')).toBeInTheDocument();
    expect(callsTo(api, '/auth/signup')).toHaveLength(0);
  });

  it('keeps the email field LTR inside the Arabic page', async () => {
    stubApi();
    renderSignup();
    expect(await screen.findByLabelText('البريد الإلكتروني')).toHaveAttribute('dir', 'ltr');
  });

  describe('Terms and Privacy acceptance (O2, Ruling M16-g)', () => {
    const versions = { terms: '2027-01-01', privacy: '2027-01-02', termsNoticeFrom: '2027-01-01', termsEffectiveFrom: '2027-01-31', material: true };

    it('renders no checkbox while LEGAL_VERSIONS is null (as shipped), and sends no acceptance fields', async () => {
      const api = stubApi({ '/auth/signup': created });
      await setLocale('en');
      renderSignup();
      await fillValid();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(1));
      const body = bodyOf(callsTo(api, '/auth/signup')[0]);
      expect(body).not.toHaveProperty('acceptTerms');
      expect(body).not.toHaveProperty('termsVersion');
      expect(body).not.toHaveProperty('privacyVersion');
    });

    it('when set, renders a required, unticked checkbox naming both versions, and refuses to submit until it is ticked', async () => {
      const api = stubApi({ '/auth/signup': created });
      await setLocale('en');
      renderSignup(versions);
      await fillValid();
      const box = screen.getByRole('checkbox', { name: /Terms of Service \(2027-01-01\).*Privacy Policy \(2027-01-02\)/ });
      expect(box).not.toBeChecked();
      expect(box).toBeRequired();

      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      expect(await screen.findByText(/Tick the box to accept the Terms of Service/)).toBeInTheDocument();
      expect(box).toHaveAttribute('aria-invalid', 'true');
      expect(callsTo(api, '/auth/signup')).toHaveLength(0);

      await userEvent.click(box);
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(1));
      expect(bodyOf(callsTo(api, '/auth/signup')[0])).toMatchObject({ acceptTerms: true, termsVersion: '2027-01-01', privacyVersion: '2027-01-02' });
    });

    it('when set, names the box in Arabic too', async () => {
      stubApi();
      renderSignup(versions);
      expect(await screen.findByRole('checkbox', { name: /شروط الخدمة.*2027-01-01.*سياسة الخصوصية.*2027-01-02/ })).toBeRequired();
    });

    it('shows a server TERMS_NOT_ACCEPTED (a version changed while the page was open) under the checkbox', async () => {
      stubApi({ '/auth/signup': reply(422, { code: 'TERMS_NOT_ACCEPTED' }) });
      await setLocale('en');
      renderSignup(versions);
      await fillValid();
      await userEvent.click(screen.getByRole('checkbox'));
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      await waitFor(() => expect(screen.getByRole('checkbox')).toHaveAttribute('aria-invalid', 'true'));
      expect(screen.getByRole('checkbox')).toHaveAccessibleDescription(/reload it first/);
    });
  });
});
