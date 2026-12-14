import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { initI18n, setLocale } from '../i18n';
import {
  LOCAL_USER_PREFIX, MFA_NUDGE_PREFIX, MFA_NUDGE_SNOOZE_MS, clearLocalUserState, isMfaNudgeDismissed,
} from '../offline/localUserState';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { GRACE_3, READ_ONLY, sessionAs, sub } from '../test/subscriptionFixtures';
import { MfaNudgeBanner } from './MfaNudgeBanner';

const KEY = `${MFA_NUDGE_PREFIX}u`;

function open({
  role = 'MANAGEMENT', mfaEnrolled = false as boolean | null, trialVerification = null as unknown, subscription = sub() as unknown, path = '/',
} = {}) {
  const api = stubApi({
    '/auth/refresh': sessionAs(role),
    '/me': reply(200, {
      id: 'u', name: 'Saif', role, mfaEnrolled, trialVerification,
      company: { id: 'c', name: 'X', defaultLocale: 'en', backdateLimitDays: 7, timezone: 'Africa/Nairobi', subscription },
    }),
  });
  render(
    <AuthProvider><SubscriptionProvider>
      <MemoryRouter initialEntries={[path]}><MfaNudgeBanner /></MemoryRouter>
    </SubscriptionProvider></AuthProvider>,
  );
  return api;
}

/** Waits for /me to be read and the render after it, then reports whether the banner shows. */
async function settledAbsent(api: ReturnType<typeof stubApi>) {
  await waitFor(() => expect(callsTo(api, '/me').length).toBeGreaterThan(0));
  await new Promise((r) => setTimeout(r, 50));
  expect(screen.queryByTestId('mfa-nudge')).toBeNull();
}

describe('MfaNudgeBanner (M14, O1, D-110)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('reminds MANAGEMENT without two-step sign-in, linking to the account page', async () => {
    open();
    const banner = await screen.findByTestId('mfa-nudge');
    expect(banner).toHaveTextContent("Protect your company's account: turn on two-step sign-in.");
    expect(screen.getByRole('link', { name: 'Set it up' })).toHaveAttribute('href', '/account/password#two-step');
  });

  it.each(['STORES_MANAGER', 'STOREKEEPER', 'ACCOUNTANT'])('says nothing to %s', async (role) => {
    await settledAbsent(open({ role }));
  });

  it('says nothing once it is on', async () => {
    await settledAbsent(open({ mfaEnrolled: true }));
  });

  it('says nothing when /me gives no boolean (an older server)', async () => {
    await settledAbsent(open({ mfaEnrolled: null }));
  });

  it('steps aside for the email-verification banner and for grace or read-only, so the strips do not stack', async () => {
    await settledAbsent(open({ trialVerification: 'available' }));
  });

  it.each([['GRACE', GRACE_3], ['READ_ONLY', READ_ONLY]])('steps aside in %s', async (_name, subscription) => {
    await settledAbsent(open({ subscription }));
  });

  it('is not shown on the account page that sets it up', async () => {
    await settledAbsent(open({ path: '/account/password' }));
  });

  it('"Remind me later" hides it for this user for 30 days, and it survives sign-out', async () => {
    const now = Date.parse('2026-12-14T08:00:00.000Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Remind me later' }));
    expect(screen.queryByTestId('mfa-nudge')).toBeNull();
    expect(localStorage.getItem(KEY)).toBe(String(now));

    // Sign-out clears the per-user habits (recent items, tags), not this.
    localStorage.setItem(`${LOCAL_USER_PREFIX.recent}u.p`, '[]');
    clearLocalUserState();
    expect(localStorage.getItem(`${LOCAL_USER_PREFIX.recent}u.p`)).toBeNull();
    expect(isMfaNudgeDismissed('u', now + MFA_NUDGE_SNOOZE_MS - 1)).toBe(true);
    expect(isMfaNudgeDismissed('u', now + MFA_NUDGE_SNOOZE_MS)).toBe(false);
    // Another user on the same phone is reminded.
    expect(isMfaNudgeDismissed('someone-else', now)).toBe(false);
  });

  it('a dismissal older than 30 days shows it again', async () => {
    const now = Date.now();
    localStorage.setItem(KEY, String(now - MFA_NUDGE_SNOOZE_MS - 1000));
    open();
    expect(await screen.findByTestId('mfa-nudge')).toBeInTheDocument();
  });

  it('a recent dismissal keeps it hidden', async () => {
    localStorage.setItem(KEY, String(Date.now() - 1000));
    await settledAbsent(open());
  });

  it.each(['junk', '', String(Date.now() + 86_400_000)])('an unreadable or future value (%s) reads as not dismissed', (value) => {
    localStorage.setItem(KEY, value);
    expect(isMfaNudgeDismissed('u')).toBe(false);
  });

  it('renders in Arabic', async () => {
    await setLocale('ar');
    open();
    expect(await screen.findByRole('link', { name: 'إعداده الآن' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ذكّرني لاحقًا' })).toBeInTheDocument();
  });
});
