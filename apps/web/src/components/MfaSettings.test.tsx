import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { initI18n, setLocale } from '../i18n';
import enErrors from '../locales/en/errors.json';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { sessionAs } from '../test/subscriptionFixtures';
import { MfaSettings } from './MfaSettings';
import { resetShellSettled, SHELL_SETTLE_CAP_MS, ShellSettleProvider } from './shell/useShellSettled';

// jsdom has no canvas, which qrcode's browser build draws on: the encoder is stubbed (as in PlatformMfa.test.tsx), and
// the browser e2e (e2e/tenant-mfa.spec.ts) proves the real PNG.
const qr = vi.hoisted(() => ({ toDataURL: vi.fn(async (_text: string, _options?: unknown) => 'data:image/png;base64,iVBORw0KGgo=') }));
vi.mock('qrcode', () => ({ default: qr, ...qr }));

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const URI = `otpauth://totp/Raseed%20Stock:saif%40example.co.ke?secret=${SECRET}&issuer=Raseed%20Stock&algorithm=SHA1&digits=6&period=30`;
const CODES = Array.from({ length: 10 }, (_, i) => `abcde-fgh${String(i).padStart(2, '0')}`);
const PASSWORD = 'correct horse battery';

const me = (mfaEnrolled: boolean | undefined) => reply(200, {
  id: 'u', name: 'Saif', role: 'STOREKEEPER', mfaEnrolled, trialVerification: null,
  company: { id: 'c', name: 'X', defaultLocale: 'en', backdateLimitDays: 7, timezone: 'Africa/Nairobi', subscription: null },
});

/** /me answers `enrolled` until a write flips it, as the server would. */
function open(enrolled: boolean | undefined, extra: Parameters<typeof stubApi>[0] = {}, role = 'STOREKEEPER', path = '/account/password') {
  const state = { enrolled };
  const api = stubApi({
    '/auth/refresh': sessionAs(role),
    '/me': () => me(state.enrolled),
    ...extra,
  });
  render(
    <AuthProvider><SubscriptionProvider>
      <MemoryRouter initialEntries={[path]}><MfaSettings /></MemoryRouter>
    </SubscriptionProvider></AuthProvider>,
  );
  return { api, state };
}

function storageText(): string {
  return JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + window.location.href;
}

describe('MfaSettings (M14, O1, D-110)', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('shows nothing until /me says, nor for a server that does not send mfaEnrolled', async () => {
    const { api } = open(undefined);
    await waitFor(() => expect(callsTo(api, '/me').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('mfa-settings')).toBeNull();
  });

  it('shows nothing while a temporary password must be changed (the server refuses /me/mfa then)', async () => {
    const api = stubApi({
      '/auth/refresh': reply(200, {
        accessToken: 't',
        user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null, mustChangePassword: true },
        company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
      }),
      '/me': me(false),
    });
    render(<AuthProvider><SubscriptionProvider><MemoryRouter><MfaSettings /></MemoryRouter></SubscriptionProvider></AuthProvider>);
    await waitFor(() => expect(callsTo(api, '/auth/refresh').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('mfa-settings')).toBeNull();
  });

  it('enrols: the setup key grouped and the otpauth link as text and a link, then password and code, then the codes once', async () => {
    const u = userEvent.setup();
    const { api, state } = open(false, {
      '/me/mfa/enroll/start': reply(200, { secret: SECRET, otpauthUri: URI }),
      '/me/mfa/enroll/confirm': () => { state.enrolled = true; return reply(200, { recoveryCodes: CODES }); },
    });
    const card = await screen.findByRole('region', { name: 'Two-step sign-in' });
    expect(within(card).getByText('Off')).toBeInTheDocument();
    await u.click(within(card).getByRole('button', { name: 'Set up two-step sign-in' }));

    expect(await screen.findByTestId('mfa-setup-key')).toHaveTextContent('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
    expect(screen.getByTestId('mfa-setup-key')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByTestId('mfa-otpauth-uri')).toHaveTextContent(URI);
    expect(screen.getByRole('link', { name: 'Open in my authenticator app' })).toHaveAttribute('href', URI);
    expect(await screen.findByRole('img', { name: 'QR code for your authenticator app' })).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    expect(qr.toDataURL).toHaveBeenCalledWith(URI, expect.anything());
    expect(storageText()).not.toContain(SECRET);

    await u.type(screen.getByLabelText('Your password (to confirm)'), PASSWORD);
    await u.type(screen.getByLabelText('Code from the app'), '123456');
    await u.click(screen.getByRole('button', { name: 'Turn on two-step sign-in' }));

    const list = await screen.findByRole('list', { name: 'Save your recovery codes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(10);
    // On already while the codes are shown, not "Off" until they are put away.
    expect(within(card).getByText('On')).toBeInTheDocument();
    expect(bodyOf(callsTo(api, '/me/mfa/enroll/confirm')[0])).toEqual({ currentPassword: PASSWORD, code: '123456' });
    expect(storageText()).not.toContain(CODES[0]);

    await u.click(screen.getByRole('button', { name: 'I have saved them' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Save your recovery codes' })).toBeNull());
    expect(await within(card).findByText('On')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make new recovery codes' })).toBeInTheDocument();
  });

  it('copies the codes with one button', async () => {
    const u = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open(false, {
      '/me/mfa/enroll/start': reply(200, { secret: SECRET, otpauthUri: URI }),
      '/me/mfa/enroll/confirm': reply(200, { recoveryCodes: CODES }),
    });
    await u.click(await screen.findByRole('button', { name: 'Set up two-step sign-in' }));
    await u.type(await screen.findByLabelText('Your password (to confirm)'), PASSWORD);
    await u.type(screen.getByLabelText('Code from the app'), '123456');
    await u.click(screen.getByRole('button', { name: 'Turn on two-step sign-in' }));
    await u.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('a wrong password is the password field\'s error; a wrong code clears the code', async () => {
    const u = userEvent.setup();
    let answer = reply(401, { code: 'WRONG_CURRENT_PASSWORD' });
    open(false, {
      '/me/mfa/enroll/start': reply(200, { secret: SECRET, otpauthUri: URI }),
      '/me/mfa/enroll/confirm': () => answer,
    });
    await u.click(await screen.findByRole('button', { name: 'Set up two-step sign-in' }));
    await u.type(await screen.findByLabelText('Your password (to confirm)'), 'not my password');
    await u.type(screen.getByLabelText('Code from the app'), '123456');
    await u.click(screen.getByRole('button', { name: 'Turn on two-step sign-in' }));
    await waitFor(() => expect(screen.getByLabelText('Your password (to confirm)')).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByText(enErrors.WRONG_CURRENT_PASSWORD)).toBeInTheDocument();
    expect(screen.getByLabelText('Code from the app')).toHaveValue('123456');

    answer = reply(401, { code: 'MFA_INVALID_CODE' });
    await u.click(screen.getByRole('button', { name: 'Turn on two-step sign-in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.MFA_INVALID_CODE);
    expect(screen.getByLabelText('Code from the app')).toHaveValue('');
    expect(screen.getByLabelText('Your password (to confirm)')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('a throttled confirm (RATE_LIMITED) says so and keeps the form', async () => {
    const u = userEvent.setup();
    open(false, {
      '/me/mfa/enroll/start': reply(200, { secret: SECRET, otpauthUri: URI }),
      '/me/mfa/enroll/confirm': reply(429, { code: 'RATE_LIMITED' }),
    });
    await u.click(await screen.findByRole('button', { name: 'Set up two-step sign-in' }));
    await u.type(await screen.findByLabelText('Your password (to confirm)'), PASSWORD);
    await u.type(screen.getByLabelText('Code from the app'), '123456');
    await u.click(screen.getByRole('button', { name: 'Turn on two-step sign-in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.RATE_LIMITED);
    expect(screen.getByTestId('mfa-setup-key')).toBeInTheDocument();
  });

  it('checks the fields on the device first', async () => {
    const u = userEvent.setup();
    const { api } = open(false, { '/me/mfa/enroll/start': reply(200, { secret: SECRET, otpauthUri: URI }) });
    await u.click(await screen.findByRole('button', { name: 'Set up two-step sign-in' }));
    await u.type(await screen.findByLabelText('Code from the app'), '12');
    await u.click(screen.getByRole('button', { name: 'Turn on two-step sign-in' }));
    await waitFor(() => expect(screen.getByLabelText('Your password (to confirm)')).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByLabelText('Code from the app')).toHaveAttribute('aria-invalid', 'true');
    expect(callsTo(api, '/me/mfa/enroll/confirm')).toHaveLength(0);
  });

  it('already on elsewhere (MFA_ALREADY_ENROLLED) goes back to the card, saying so, and re-reads /me', async () => {
    const u = userEvent.setup();
    const { api, state } = open(false, {
      '/me/mfa/enroll/start': reply(200, { secret: SECRET, otpauthUri: URI }),
      '/me/mfa/enroll/confirm': () => { state.enrolled = true; return reply(409, { code: 'MFA_ALREADY_ENROLLED' }); },
    });
    await u.click(await screen.findByRole('button', { name: 'Set up two-step sign-in' }));
    await u.type(await screen.findByLabelText('Your password (to confirm)'), PASSWORD);
    await u.type(screen.getByLabelText('Code from the app'), '123456');
    const reads = callsTo(api, '/me').length;
    await u.click(screen.getByRole('button', { name: 'Turn on two-step sign-in' }));
    expect(await screen.findByRole('status')).toHaveTextContent(enErrors.MFA_ALREADY_ENROLLED);
    await waitFor(() => expect(callsTo(api, '/me').length).toBeGreaterThan(reads));
    expect(await screen.findByText('On')).toBeInTheDocument();
  });

  it('new recovery codes: a current code, then the new codes once', async () => {
    const u = userEvent.setup();
    const { api } = open(true, { '/me/mfa/recovery-codes': reply(200, { recoveryCodes: CODES }) });
    await u.click(await screen.findByRole('button', { name: 'Make new recovery codes' }));
    await u.type(screen.getByLabelText('Code from the app'), '654321');
    await u.click(screen.getByRole('button', { name: 'Make new codes' }));
    expect(await screen.findByRole('list', { name: 'Save your recovery codes' })).toBeInTheDocument();
    expect(bodyOf(callsTo(api, '/me/mfa/recovery-codes')[0])).toEqual({ code: '654321' });
  });

  it('turning it off needs the password and a code, then says it is off', async () => {
    const u = userEvent.setup();
    const { api, state } = open(true, {
      '/me/mfa/disable': () => { state.enrolled = false; return reply(200, {}); },
    });
    await u.click(await screen.findByRole('button', { name: 'Turn off two-step sign-in' }));
    await u.type(screen.getByLabelText('Your password (to confirm)'), PASSWORD);
    await u.type(screen.getByLabelText('Code from the app'), '654321');
    await u.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Two-step sign-in is off.');
    expect(bodyOf(callsTo(api, '/me/mfa/disable')[0])).toEqual({ currentPassword: PASSWORD, code: '654321' });
    expect(await screen.findByText('Off')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set up two-step sign-in' })).toBeInTheDocument();
  });

  it('cancel leaves a form without sending anything', async () => {
    const u = userEvent.setup();
    const { api } = open(true, { '/me/mfa/disable': reply(200, {}) });
    await u.click(await screen.findByRole('button', { name: 'Turn off two-step sign-in' }));
    await u.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Make new recovery codes' })).toBeInTheDocument();
    expect(callsTo(api, '/me/mfa/disable')).toHaveLength(0);
  });

  it('scrolls itself into view when opened from the nudge (#two-step)', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    open(false, {}, 'MANAGEMENT', '/account/password#two-step');
    await screen.findByTestId('mfa-settings');
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
  });

  it('on a cold load the shell holds, it scrolls once the page shows, not into the hidden page (M22 T15)', async () => {
    resetShellSettled();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    stubApi({ '/auth/refresh': sessionAs('MANAGEMENT'), '/me': me(false), '/legal/status': reply(200, null) });
    // No AlertBanner here, so the alerts read never settles: the shell holds until the cap.
    render(
      <AuthProvider><SubscriptionProvider><ShellSettleProvider>
        <MemoryRouter initialEntries={['/account/password#two-step']}><MfaSettings /></MemoryRouter>
      </ShellSettleProvider></SubscriptionProvider></AuthProvider>,
    );
    await screen.findByTestId('mfa-settings');
    expect(scroll).not.toHaveBeenCalled();
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1), { timeout: SHELL_SETTLE_CAP_MS + 1000 });
    resetShellSettled();
  });

  it('renders in Arabic, the key and link left to right', async () => {
    const u = userEvent.setup();
    await setLocale('ar');
    open(false, { '/me/mfa/enroll/start': reply(200, { secret: SECRET, otpauthUri: URI }) });
    await u.click(await screen.findByRole('button', { name: 'إعداد تسجيل الدخول بخطوتين' }));
    expect(await screen.findByTestId('mfa-setup-key')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByTestId('mfa-otpauth-uri')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByLabelText('الرمز من التطبيق')).toHaveAttribute('dir', 'ltr');
  });
});
