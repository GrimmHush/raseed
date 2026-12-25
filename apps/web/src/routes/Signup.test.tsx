import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { TermsVersionMeta } from '@raseed/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { Signup, TERMS_READ_WAIT_MS } from './Signup';

function renderSignup() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <Signup />
      </AuthProvider>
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

  it('the source select is optional: submitting without it sends no signupSource', async () => {
    const api = stubApi({ '/auth/signup': created });
    await setLocale('en');
    renderSignup();
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(1));
    expect(bodyOf(callsTo(api, '/auth/signup')[0])).not.toHaveProperty('signupSource');
  });

  it("choosing 'Friend or colleague' sends signupSource REFERRAL", async () => {
    const api = stubApi({ '/auth/signup': created });
    await setLocale('en');
    renderSignup();
    await fillValid();
    await userEvent.selectOptions(screen.getByLabelText('How did you hear about us? (optional)'), 'Friend or colleague');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(1));
    expect(bodyOf(callsTo(api, '/auth/signup')[0])).toMatchObject({ signupSource: 'REFERRAL' });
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

    expect(await screen.findByRole('alert')).toHaveTextContent('This email already has an account. Use another one, or log in with it.');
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
    expect(screen.getAllByText('Use at least 12 characters.').length).toBeGreaterThan(0);
    // The rule must not vanish at the moment the user has broken it.
    expect(screen.getByText('At least 12 characters')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
      'At least 12 characters Use at least 12 characters.',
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

    expect((await screen.findAllByText('Enter an email address.')).length).toBeGreaterThan(0);
    expect(callsTo(api, '/auth/signup')).toHaveLength(0);
  });

  it('keeps the email field LTR inside the Arabic page', async () => {
    stubApi();
    renderSignup();
    expect(await screen.findByLabelText('البريد الإلكتروني')).toHaveAttribute('dir', 'ltr');
  });

  describe('required marks, blur validation and the error summary (M22 Task 2)', () => {
    it('the four fields are required', async () => {
      stubApi();
      await setLocale('en');
      renderSignup();
      for (const name of ['Company name', 'Your name', 'Email', 'Password']) {
        expect(screen.getByLabelText(name)).toHaveAttribute('aria-required', 'true');
      }
      // Only the optional question is marked (M33).
      expect(screen.queryByText('(required)')).toBeNull();
      expect(screen.getByLabelText('How did you hear about us? (optional)')).not.toHaveAttribute('aria-required');
    });

    it('validates the email on blur with the submit\'s message', async () => {
      stubApi();
      await setLocale('en');
      renderSignup();
      const u = userEvent.setup();
      const email = screen.getByLabelText('Email');
      await u.type(email, 'not-an-email');
      expect(email).not.toHaveAttribute('aria-invalid');
      await u.tab();
      expect(email).toHaveAttribute('aria-invalid', 'true');
      const blurText = document.getElementById('email-error')!.textContent;
      expect(blurText).toBe('Enter a full email address, like name@example.com.');
      // The same text the submit gives (control).
      await u.click(screen.getByRole('button', { name: 'Create account' }));
      expect(document.getElementById('email-error')!.textContent).toBe(blurText);
    });

    it('an error goes at the keystroke that fixes it, and a blur toward the submit button adds none (the click must not be lost to a layout shift)', async () => {
      stubApi();
      await setLocale('en');
      renderSignup();
      const u = userEvent.setup();
      const email = screen.getByLabelText('Email');
      await u.type(email, 'not-an-email');
      await u.tab();
      expect(email).toHaveAttribute('aria-invalid', 'true');
      await u.clear(email);
      await u.type(email, 'amina@example.com');
      expect(email).not.toHaveAttribute('aria-invalid');
      await u.type(email, '@');
      fireEvent.focusOut(email, { relatedTarget: screen.getByRole('button', { name: 'Create account' }) });
      expect(email).not.toHaveAttribute('aria-invalid');
      // Control: the same blur anywhere else shows it.
      fireEvent.focusOut(email, { relatedTarget: null });
      await waitFor(() => expect(email).toHaveAttribute('aria-invalid', 'true'));
    });

    it('tabbing past an untouched field shows no error', async () => {
      stubApi();
      await setLocale('en');
      renderSignup();
      const u = userEvent.setup();
      await u.click(screen.getByLabelText('Company name'));
      await u.tab();
      await u.tab();
      await u.tab();
      await u.tab();
      expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
    });

    it('keeps a DISPOSABLE_EMAIL error until the email changes', async () => {
      stubApi({ '/auth/signup': reply(400, { code: 'DISPOSABLE_EMAIL' }) });
      await setLocale('en');
      renderSignup();
      await fillValid('correct horse battery', 'x@mailinator.com');
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      const text = "Temporary email addresses can't be used. Enter an email you will keep.";
      await waitFor(() => expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(text));

      const u = userEvent.setup();
      await u.click(screen.getByLabelText('Email'));
      await u.tab();
      expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(text);

      await u.type(screen.getByLabelText('Email'), 'x');
      await u.tab();
      expect(screen.getByLabelText('Email')).not.toHaveAccessibleDescription(text);
      expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid');
    });

    it('a failed submit shows the summary and focuses it', async () => {
      const api = stubApi();
      await setLocale('en');
      renderSignup();
      const u = userEvent.setup();
      await u.type(screen.getByLabelText('Company name'), 'Nairobi Contractors');
      await u.click(screen.getByRole('button', { name: 'Create account' }));
      const heading = await screen.findByRole('heading', { name: 'Fix 3 problems before saving' });
      await waitFor(() => expect(heading.parentElement).toHaveFocus());
      expect(callsTo(api, '/auth/signup')).toHaveLength(0);
      await u.click(within(heading.parentElement!).getByRole('link', { name: 'Enter an email address.' }));
      expect(screen.getByLabelText('Email')).toHaveFocus();
    });

    it('renders the summary in Arabic', async () => {
      stubApi();
      await setLocale('ar');
      renderSignup();
      await userEvent.click(screen.getByRole('button', { name: 'إنشاء الحساب' }));
      const heading = await screen.findByRole('heading', { name: 'أصلح 4 مشكلات قبل الحفظ' });
      await waitFor(() => expect(heading.parentElement).toHaveFocus());
    });
  });

  describe('Terms acceptance (O2, Ruling M16-g; M17c T1, C3)', () => {
    const version: TermsVersionMeta = {
      version: '2027-01-01',
      publishedAt: '2027-01-01T09:00:00.000Z',
      effectiveAt: '2027-01-01T09:00:00.000Z',
      isMaterial: false,
    };
    /** `GET /legal/terms/current/meta` with a published version (fix round 1, M8: no bodies). */
    const published = { '/legal/terms/current/meta': reply(200, { current: version }) };

    it('reads the light, cacheable meta route, never the full version with its bodies (M8)', async () => {
      const api = stubApi({ ...published });
      await setLocale('en');
      renderSignup();
      await screen.findByRole('checkbox', { name: /Terms of Service \(2027-01-01\)/ });
      // D-199: the Privacy Policy is Part B of the same body, linked by its anchor.
      expect(screen.getByRole('link', { name: 'Read the Privacy Policy' })).toHaveAttribute('href', '/terms/2027-01-01#privacy');
      expect(callsTo(api, '/legal/terms/current/meta')).toHaveLength(1);
      expect(callsTo(api, '/legal/terms/current')).toHaveLength(0);
    });

    it('renders no checkbox while no version is published (as shipped), and sends no acceptance fields', async () => {
      const api = stubApi({ '/auth/signup': created, '/legal/terms/current/meta': reply(200, { current: null }) });
      await setLocale('en');
      renderSignup();
      await fillValid();
      await waitFor(() => expect(callsTo(api, '/legal/terms/current/meta')).toHaveLength(1));
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(1));
      const body = bodyOf(callsTo(api, '/auth/signup')[0]);
      expect(body).not.toHaveProperty('acceptTerms');
      expect(body).not.toHaveProperty('termsVersion');
      expect(body).not.toHaveProperty('privacyVersion');
    });

    it('renders no checkbox when the version cannot be read (the server then answers for itself)', async () => {
      stubApi({ '/legal/terms/current/meta': reply(500, { code: 'INTERNAL' }) });
      await setLocale('en');
      renderSignup();
      await fillValid();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('with a published version, renders a required, unticked checkbox naming it, and refuses to submit until it is ticked', async () => {
      const api = stubApi({ '/auth/signup': created, ...published });
      await setLocale('en');
      renderSignup();
      await fillValid();
      const box = await screen.findByRole('checkbox', { name: /Terms of Service \(2027-01-01\).*Privacy Policy \(2027-01-01\)/ });
      expect(box).not.toBeChecked();
      expect(box).toBeRequired();

      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      expect((await screen.findAllByText(/Tick the box to accept the Terms of Service/)).length).toBeGreaterThan(0);
      expect(box).toHaveAttribute('aria-invalid', 'true');
      expect(callsTo(api, '/auth/signup')).toHaveLength(0);

      await userEvent.click(box);
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(1));
      expect(bodyOf(callsTo(api, '/auth/signup')[0])).toMatchObject({ acceptTerms: true, termsVersion: '2027-01-01', privacyVersion: '2027-01-01' });
    });

    it('with a published version, names the box in Arabic too', async () => {
      stubApi(published);
      renderSignup();
      expect(await screen.findByRole('checkbox', { name: /شروط الخدمة.*2027-01-01.*سياسة الخصوصية.*2027-01-01/ })).toBeRequired();
    });

    it('shows a server TERMS_NOT_ACCEPTED (a version changed while the page was open) under the checkbox', async () => {
      stubApi({ '/auth/signup': reply(422, { code: 'TERMS_NOT_ACCEPTED' }), ...published });
      await setLocale('en');
      renderSignup();
      await fillValid();
      await userEvent.click(await screen.findByRole('checkbox'));
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      await waitFor(() => expect(screen.getByRole('checkbox')).toHaveAttribute('aria-invalid', 'true'));
      expect(screen.getByRole('checkbox')).toHaveAccessibleDescription(/reload it first/);
    });

    // M17c Task 3 (Task 1 concern 9): the wiring around a database-held version.
    it('links the box to the version\'s public page, in a new tab so the form is kept', async () => {
      stubApi(published);
      await setLocale('en');
      renderSignup();
      const link = await screen.findByRole('link', { name: 'Read the Terms' });
      expect(link).toHaveAttribute('href', '/terms/2027-01-01');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('keeps submit disabled until the version read settles, so a form is never sent without its box', async () => {
      const meta = deferred<Reply>();
      stubApi({ '/legal/terms/current/meta': () => meta.promise });
      await setLocale('en');
      renderSignup();
      const submit = screen.getByRole('button', { name: 'Create account' });
      expect(submit).toBeDisabled();
      meta.resolve(reply(200, { current: version }));
      await screen.findByRole('checkbox');
      expect(submit).toBeEnabled();
    });

    // Fix round 1 (M3): the wait is explained, and the note goes once the read settles.
    it('says it is loading the terms while submit waits on the read', async () => {
      const meta = deferred<Reply>();
      stubApi({ '/legal/terms/current/meta': () => meta.promise });
      await setLocale('en');
      renderSignup();
      expect(screen.getByRole('status')).toHaveTextContent('Loading the terms…');
      expect(screen.getByRole('button', { name: 'Create account' })).toHaveAccessibleDescription('Loading the terms…');
      meta.resolve(reply(200, { current: version }));
      await screen.findByRole('checkbox');
      expect(screen.queryByText('Loading the terms…')).toBeNull();
    });

    it('says it in Arabic too', async () => {
      stubApi({ '/legal/terms/current/meta': () => new Promise<Reply>(() => undefined) });
      renderSignup();
      expect(screen.getByRole('status')).toHaveTextContent('جارٍ تحميل الشروط…');
    });

    // Fix round 1 (M2): the re-ask after TERMS_NOT_ACCEPTED is part of the submit: a second click cannot start another.
    it('a second click while the terms are asked again after TERMS_NOT_ACCEPTED starts no second signup', async () => {
      const refetch = deferred<Reply>();
      let metaCalls = 0;
      const api = stubApi({
        '/legal/terms/current/meta': () => (++metaCalls === 1 ? reply(200, { current: version }) : refetch.promise),
        '/auth/signup': reply(422, { code: 'TERMS_NOT_ACCEPTED' }),
      });
      await setLocale('en');
      renderSignup();
      await fillValid();
      await userEvent.click(await screen.findByRole('checkbox'));
      const submit = screen.getByRole('button', { name: 'Create account' });
      await userEvent.click(submit);
      await waitFor(() => expect(callsTo(api, '/legal/terms/current/meta')).toHaveLength(2));
      expect(submit).toBeDisabled();
      expect(submit).toHaveAttribute('aria-busy', 'true');
      await userEvent.click(submit);
      expect(callsTo(api, '/auth/signup')).toHaveLength(1);
      refetch.resolve(reply(200, { current: version }));
      await waitFor(() => expect(submit).toBeEnabled());
      expect(callsTo(api, '/auth/signup')).toHaveLength(1);
    });

    it('a version read that never answers stops holding submit after TERMS_READ_WAIT_MS', async () => {
      await setLocale('en');
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        stubApi({ '/legal/terms/current/meta': () => new Promise<Reply>(() => undefined) });
        renderSignup();
        const submit = screen.getByRole('button', { name: 'Create account' });
        await act(async () => { vi.advanceTimersByTime(TERMS_READ_WAIT_MS - 1); });
        expect(submit).toBeDisabled();
        await act(async () => { vi.advanceTimersByTime(1); });
        expect(submit).toBeEnabled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('a failed version read still settles: submit is enabled and the server answers for itself', async () => {
      stubApi({ '/legal/terms/current/meta': reply(500, { code: 'INTERNAL' }) });
      await setLocale('en');
      renderSignup();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled());
    });

    it('on TERMS_NOT_ACCEPTED with no box shown (the read failed, or a version was published since), asks again past the cache and shows the box', async () => {
      let metaCalls = 0;
      let signups = 0;
      const api = stubApi({
        '/legal/terms/current/meta': () => (++metaCalls === 1 ? reply(500, { code: 'INTERNAL' }) : reply(200, { current: version })),
        '/auth/signup': () => (++signups === 1 ? reply(422, { code: 'TERMS_NOT_ACCEPTED' }) : created),
      });
      await setLocale('en');
      renderSignup();
      await fillValid();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled());
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      const box = await screen.findByRole('checkbox', { name: /Terms of Service \(2027-01-01\)/ });
      expect(box).not.toBeChecked();
      expect(box).toHaveAttribute('aria-invalid', 'true');
      expect(callsTo(api, '/legal/terms/current/meta')[1]![1]).toMatchObject({ cache: 'reload' });
      await userEvent.click(box);
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      await waitFor(() => expect(callsTo(api, '/auth/signup')).toHaveLength(2));
      expect(bodyOf(callsTo(api, '/auth/signup')[1])).toMatchObject({ acceptTerms: true, termsVersion: '2027-01-01' });
    });

    it('on TERMS_NOT_ACCEPTED because a newer version was published, the box names it and is unticked again', async () => {
      let metaCalls = 0;
      stubApi({
        '/legal/terms/current/meta': () => reply(200, { current: ++metaCalls === 1 ? version : { ...version, version: '2027-01-02' } }),
        '/auth/signup': reply(422, { code: 'TERMS_NOT_ACCEPTED' }),
      });
      await setLocale('en');
      renderSignup();
      await fillValid();
      await userEvent.click(await screen.findByRole('checkbox', { name: /2027-01-01/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
      const box = await screen.findByRole('checkbox', { name: /Terms of Service \(2027-01-02\)/ });
      expect(box).not.toBeChecked();
      expect(box).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('link', { name: 'Read the Terms' })).toHaveAttribute('href', '/terms/2027-01-02');
    });
  });
});
