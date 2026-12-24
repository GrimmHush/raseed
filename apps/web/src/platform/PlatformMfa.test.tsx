import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, callsToPath, reply, stubApi } from '../test/stubApi';
import { PlatformApp } from './PlatformApp';
import { getPlatformToken, resetPlatformSession } from './platformClient';

// jsdom has no canvas, which qrcode's browser build draws on: the encoder is stubbed here, and the browser e2e
// (e2e/platform-mfa.spec.ts) proves the real PNG.
const qr = vi.hoisted(() => ({ toDataURL: vi.fn(async (_text: string, _options?: unknown) => 'data:image/png;base64,iVBORw0KGgo=') }));
vi.mock('qrcode', () => ({ default: qr, ...qr }));

const TOKEN = 'platform-secret-token';
const MFA_TOKEN = 'mfa-step-token';
const ADMIN = { id: 'a', email: 'op@raseed.test', name: 'Op' };
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const URI = `otpauth://totp/Raseed%20Stock%20Platform:op%40raseed.test?secret=${SECRET}&issuer=Raseed%20Stock%20Platform`;
const CODES = Array.from({ length: 10 }, (_, i) => `abcd-ef${String(i).padStart(2, '0')}`);
const session = { accessToken: TOKEN, expiresIn: 3600, admin: ADMIN };
const console_ = {
  '/platform/companies': reply(200, { companies: [] }),
  '/platform/payment-events/unmatched': reply(200, { events: [] }),
};

function renderLogin() {
  return render(
    <MemoryRouter initialEntries={['/platform/login']}>
      <Routes>
        <Route path="/platform/*" element={<PlatformApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function signInWithPassword(user: ReturnType<typeof userEvent.setup>, labels = { email: 'Email', password: 'Password', submit: 'Sign in' }) {
  await user.type(screen.getByLabelText(labels.email), 'op@raseed.test');
  await user.type(screen.getByLabelText(labels.password), 'a long operator password');
  await user.click(screen.getByRole('button', { name: labels.submit }));
}

function storageText(): string {
  return JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + window.location.href;
}

describe('platform sign-in, second factor (M10 gap 7)', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    resetPlatformSession();
    qr.toDataURL.mockClear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('MFA_REQUIRED', () => {
    it('asks for a 6-digit code and opens the console once it verifies', async () => {
      const user = userEvent.setup();
      const api = stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/verify': reply(200, session),
        ...console_,
      });
      renderLogin();
      await signInWithPassword(user);

      const code = await screen.findByLabelText('Authentication code');
      expect(code).toHaveAttribute('inputmode', 'numeric');
      expect(code).toHaveAttribute('autocomplete', 'one-time-code');
      expect(screen.getByRole('button', { name: 'Use a recovery code' })).toBeInTheDocument();
      expect(getPlatformToken()).toBeNull();

      await user.type(code, '123456');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      expect(await screen.findByRole('heading', { name: 'Companies' })).toBeInTheDocument();
      expect(bodyOf(callsTo(api, '/platform/auth/mfa/verify')[0])).toEqual({ mfaToken: MFA_TOKEN, code: '123456' });
      expect(getPlatformToken()).toBe(TOKEN);
      expect(storageText()).not.toContain(TOKEN);
      expect(storageText()).not.toContain(MFA_TOKEN);
    });

    it('takes a recovery code instead, through the toggle', async () => {
      const user = userEvent.setup();
      const api = stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/verify': reply(200, { ...session, recoveryCodesRemaining: 9 }),
        ...console_,
      });
      renderLogin();
      await signInWithPassword(user);
      await user.click(await screen.findByRole('button', { name: 'Use a recovery code' }));

      const field = screen.getByLabelText('Recovery code');
      expect(field).not.toHaveAttribute('inputmode', 'numeric');
      await user.type(field, 'abcd-ef01');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      // Final review I3: the console waits behind a notice of the codes left; 9 is not few, so no advice.
      expect(await screen.findByRole('heading', { name: 'Signed in with a recovery code' })).toBeInTheDocument();
      expect(screen.getByText('That code is now spent. 9 recovery codes are left.')).toBeInTheDocument();
      expect(screen.queryByText(/platform:reset-mfa/)).not.toBeInTheDocument();
      expect(getPlatformToken()).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Continue' }));

      expect(await screen.findByRole('heading', { name: 'Companies' })).toBeInTheDocument();
      expect(getPlatformToken()).toBe(TOKEN);
      expect(bodyOf(callsTo(api, '/platform/auth/mfa/verify')[0])).toEqual({ mfaToken: MFA_TOKEN, recoveryCode: 'abcd-ef01' });
    });

    it.each([
      [4, 'That code is now spent. 4 recovery codes are left.', false],
      [3, 'That code is now spent. 3 recovery codes are left.', true],
      [1, 'That code is now spent. 1 recovery code is left.', true],
      [0, 'That code is now spent. 0 recovery codes are left.', true],
    ])('after a recovery code with %i left, says so and advises the CLI reset only at 3 or fewer', async (remaining, text, advised) => {
      const user = userEvent.setup();
      stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/verify': reply(200, { ...session, recoveryCodesRemaining: remaining }),
      });
      renderLogin();
      await signInWithPassword(user);
      await user.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
      await user.type(screen.getByLabelText('Recovery code'), 'abcd-ef01');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      expect(await screen.findByText(text)).toBeInTheDocument();
      const advice = screen.queryByText(/platform:reset-mfa/);
      if (advised) expect(advice).toHaveTextContent('enrol again: that issues 10 new codes');
      else expect(advice).not.toBeInTheDocument();
    });

    it('says the codes left in Arabic, with its plural forms and Western digits', async () => {
      await setLocale('ar');
      const user = userEvent.setup();
      stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/verify': reply(200, { ...session, recoveryCodesRemaining: 2 }),
      });
      renderLogin();
      await signInWithPassword(user, { email: 'البريد الإلكتروني', password: 'كلمة المرور', submit: 'تسجيل الدخول' });
      await user.click(await screen.findByRole('button', { name: 'استخدم رمز استرداد' }));
      await user.type(screen.getByLabelText('رمز الاسترداد'), 'abcd-ef01');
      await user.click(screen.getByRole('button', { name: 'تحقّق' }));

      expect(await screen.findByRole('heading', { name: 'تم تسجيل الدخول برمز استرداد' })).toBeInTheDocument();
      expect(screen.getByText('استُخدم هذا الرمز. يتبقى رمزا استرداد (2).')).toBeInTheDocument();
      expect(screen.getByText(/platform:reset-mfa/)).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/[٠-٩۰-۹]/);
    });

    it('shows MFA_INVALID_CODE translated and clears the field', async () => {
      const user = userEvent.setup();
      stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/verify': reply(401, { code: 'MFA_INVALID_CODE' }),
      });
      renderLogin();
      await signInWithPassword(user);
      const code = await screen.findByLabelText('Authentication code');
      await user.type(code, '000000');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('The code is not correct, or it has already been used.');
      expect(screen.getByLabelText('Authentication code')).toHaveValue('');
      expect(getPlatformToken()).toBeNull();
    });

    it('checks the code is 6 digits before sending it', async () => {
      const user = userEvent.setup();
      const api = stubApi({ '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: MFA_TOKEN }) });
      renderLogin();
      await signInWithPassword(user);
      await user.type(await screen.findByLabelText('Authentication code'), '12');
      await user.click(screen.getByRole('button', { name: 'Verify' }));
      expect(await screen.findByLabelText('Authentication code')).toHaveAttribute('aria-invalid', 'true');
      expect(callsTo(api, '/platform/auth/mfa/verify')).toHaveLength(0);
    });

    it('goes back to the password step when the step token has expired (MFA_TOKEN_INVALID)', async () => {
      const user = userEvent.setup();
      stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/verify': reply(401, { code: 'MFA_TOKEN_INVALID' }),
      });
      renderLogin();
      await signInWithPassword(user);
      await user.type(await screen.findByLabelText('Authentication code'), '123456');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('This sign-in step has expired.');
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      expect(screen.queryByLabelText('Authentication code')).not.toBeInTheDocument();
    });

    it('a 429 is shown as RATE_LIMITED and the step stays', async () => {
      const user = userEvent.setup();
      stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/verify': reply(429, { code: 'RATE_LIMITED' }),
      });
      renderLogin();
      await signInWithPassword(user);
      await user.type(await screen.findByLabelText('Authentication code'), '123456');
      await user.click(screen.getByRole('button', { name: 'Verify' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries in a short time. Wait a minute, then try again.');
      expect(screen.getByLabelText('Authentication code')).toBeInTheDocument();
    });
  });

  describe('MFA_ENROLL_REQUIRED', () => {
    function stubEnrol() {
      return stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_ENROLL_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/enroll/start': reply(200, { otpauthUri: URI, secret: SECRET }),
        '/platform/auth/mfa/enroll/confirm': reply(200, { ...session, recoveryCodes: CODES }),
        ...console_,
      });
    }

    it('shows the QR and the key in groups of 4, then the 10 recovery codes once, and only then the console', async () => {
      const user = userEvent.setup();
      const api = stubEnrol();
      renderLogin();
      await signInWithPassword(user);

      const qrImage = await screen.findByRole('img', { name: 'QR code for your authenticator app' });
      expect(qrImage.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
      expect(qr.toDataURL).toHaveBeenCalledWith(URI, expect.anything());
      expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
      expect(callsTo(api, '/platform/auth/mfa/enroll/start')).toHaveLength(1);
      expect(bodyOf(callsTo(api, '/platform/auth/mfa/enroll/start')[0])).toEqual({ mfaToken: MFA_TOKEN });

      const code = screen.getByLabelText('Code from the app');
      expect(code).toHaveAttribute('inputmode', 'numeric');
      expect(code).toHaveAttribute('autocomplete', 'one-time-code');
      await user.type(code, '654321');
      await user.click(screen.getByRole('button', { name: 'Confirm' }));
      expect(bodyOf(callsTo(api, '/platform/auth/mfa/enroll/confirm')[0])).toEqual({ mfaToken: MFA_TOKEN, code: '654321' });

      const list = await screen.findByRole('list', { name: 'Save your recovery codes' });
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(CODES);
      // Not signed in yet: the console waits for "I have saved them".
      expect(getPlatformToken()).toBeNull();
      expect(callsToPath(api, '/platform/companies')).toHaveLength(0);

      await user.click(screen.getByRole('button', { name: 'Copy' }));
      expect(await navigator.clipboard.readText()).toBe(CODES.join('\n'));
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'I have saved them' }));
      expect(await screen.findByRole('heading', { name: 'Companies' })).toBeInTheDocument();
      expect(getPlatformToken()).toBe(TOKEN);
      // Shown once: none of it outlives the screen in storage or the URL.
      const stored = storageText();
      for (const value of [TOKEN, MFA_TOKEN, SECRET, CODES[0]!]) expect(stored).not.toContain(value);
    });

    it('a wrong first code shows MFA_INVALID_CODE and clears the field, keeping the same key', async () => {
      const user = userEvent.setup();
      stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_ENROLL_REQUIRED', mfaToken: MFA_TOKEN }),
        '/platform/auth/mfa/enroll/start': reply(200, { otpauthUri: URI, secret: SECRET }),
        '/platform/auth/mfa/enroll/confirm': reply(401, { code: 'MFA_INVALID_CODE' }),
      });
      renderLogin();
      await signInWithPassword(user);
      await user.type(await screen.findByLabelText('Code from the app'), '111111');
      await user.click(screen.getByRole('button', { name: 'Confirm' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('The code is not correct');
      expect(screen.getByLabelText('Code from the app')).toHaveValue('');
      expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    });
  });

  it('renders Arabic RTL with Western digits', async () => {
    await setLocale('ar');
    const user = userEvent.setup();
    stubApi({
      '/platform/auth/login': reply(200, { status: 'MFA_ENROLL_REQUIRED', mfaToken: MFA_TOKEN }),
      '/platform/auth/mfa/enroll/start': reply(200, { otpauthUri: URI, secret: SECRET }),
      '/platform/auth/mfa/enroll/confirm': reply(200, { ...session, recoveryCodes: CODES }),
    });
    renderLogin();
    await signInWithPassword(user, { email: 'البريد الإلكتروني', password: 'كلمة المرور', submit: 'تسجيل الدخول' });

    expect(await screen.findByRole('heading', { name: 'إعداد التحقق بخطوتين' })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText(/6 أرقام/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('الرمز من التطبيق'), '654321');
    await user.click(screen.getByRole('button', { name: 'تأكيد' }));
    expect(await screen.findByText(/الـ10/)).toBeInTheDocument();
    await waitFor(() => expect(document.body.textContent).not.toMatch(/[٠-٩۰-۹]/));
  });
});
