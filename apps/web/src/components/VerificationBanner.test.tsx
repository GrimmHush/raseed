import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { referenceData } from '../test/offlineFixtures';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { sessionAs, sub } from '../test/subscriptionFixtures';
import { VerificationBanner } from './VerificationBanner';

const TRIAL = sub({ status: 'TRIALING', daysLeft: 3, trialEndsAt: '2026-12-14T09:00:00.000Z', periodEndsAt: null });

function open(trialVerification: unknown, extra: Record<string, unknown> = {}, role = 'MANAGEMENT') {
  const body = meBody(trialVerification);
  const api = stubApi({
    '/auth/refresh': sessionAs(role), '/me': reply(200, body),
    '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
    ...extra,
  });
  render(
    <AuthProvider><OfflineProvider><SubscriptionProvider>
      <MemoryRouter><VerificationBanner /></MemoryRouter>
    </SubscriptionProvider></OfflineProvider></AuthProvider>,
  );
  return api;
}

const meBody = (trialVerification: unknown) => ({
  id: 'u', name: 'Saif', role: 'MANAGEMENT', trialVerification,
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', backdateLimitDays: 7, timezone: 'Africa/Nairobi', subscription: TRIAL },
});

describe('VerificationBanner (M11 gap 9)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('says nothing when /me says null, even for an unverified user', async () => {
    const api = open(null);
    await waitFor(() => expect(callsTo(api, '/me').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('verification-banner')).toBeNull();
  });

  it("'available' says the trial ends on the date unless verified, with Resend", async () => {
    open('available');
    const banner = await screen.findByTestId('verification-banner');
    expect(banner).toHaveTextContent('Verify your email to keep your 7-day trial. Without it the trial ends on 2026-12-14.');
    expect(screen.getByRole('button', { name: 'Resend email' })).toBeEnabled();
  });

  it("'phone-only' says 3 days and how to upgrade, with no resend", async () => {
    open('phone-only');
    const banner = await screen.findByTestId('verification-banner');
    expect(banner).toHaveTextContent('Your trial is 3 days.');
    expect(screen.getByRole('link', { name: 'Go to billing' })).toHaveAttribute('href', '/settings/billing');
    expect(screen.queryByRole('button', { name: /Resend/ })).toBeNull();
  });

  it('resends, confirms, and holds the button for the cooldown', async () => {
    const api = open('available', { '/me/verification-email': reply(202, {}) });
    const u = userEvent.setup();
    await screen.findByTestId('verification-banner');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await u.click(screen.getByRole('button', { name: 'Resend email' }));
    expect(await screen.findByText('Verification email sent. Check your inbox.')).toBeInTheDocument();
    expect(callsTo(api, '/me/verification-email')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Resend email \(60\)/ })).toBeDisabled();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(await screen.findByRole('button', { name: 'Resend email' })).toBeEnabled();
  });

  it('shows the error text when the resend is refused', async () => {
    open('available', { '/me/verification-email': reply(429, { code: 'RATE_LIMITED' }) });
    await screen.findByTestId('verification-banner');
    await userEvent.click(screen.getByRole('button', { name: 'Resend email' }));
    expect(await screen.findByText('Too many attempts. Wait a moment and try again.')).toBeInTheDocument();
  });

  it('refreshes /me on ALREADY_VERIFIED and disappears once it says null', async () => {
    let reads = 0;
    open('available', {
      '/me': () => {
        reads += 1;
        return reply(200, { id: 'u', name: 'S', role: 'MANAGEMENT', trialVerification: reads > 1 ? null : 'available',
          company: { id: 'c', name: 'C', defaultLocale: 'en', backdateLimitDays: 7, timezone: 'Africa/Nairobi', subscription: TRIAL } });
      },
      '/me/verification-email': reply(409, { code: 'ALREADY_VERIFIED' }),
    });
    await screen.findByTestId('verification-banner');
    await userEvent.click(screen.getByRole('button', { name: 'Resend email' }));
    await waitFor(() => expect(screen.queryByTestId('verification-banner')).toBeNull());
  });

  it('renders a date-less line when the trial end is unknown', async () => {
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/me': reply(200, { ...meBody('available'), company: { ...meBody('available').company, subscription: { ...TRIAL, trialEndsAt: null } } }),
      '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
    });
    render(
      <AuthProvider><OfflineProvider><SubscriptionProvider>
        <MemoryRouter><VerificationBanner /></MemoryRouter>
      </SubscriptionProvider></OfflineProvider></AuthProvider>,
    );
    const banner = await screen.findByTestId('verification-banner');
    expect(banner).toHaveTextContent('Without it the trial ends early.');
    expect(banner.textContent).not.toMatch(/ends on/);
  });

  it('shows the translated error for 403 FORBIDDEN and keeps Resend', async () => {
    open('available', { '/me/verification-email': reply(403, { code: 'FORBIDDEN' }) });
    await screen.findByTestId('verification-banner');
    await userEvent.click(screen.getByRole('button', { name: 'Resend email' }));
    expect(await screen.findByText('You do not have permission to do that.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend email' })).toBeEnabled();
  });

  it('shows the error for 409 EMAIL_NOT_SET and hides Resend', async () => {
    open('available', { '/me/verification-email': reply(409, { code: 'EMAIL_NOT_SET' }) });
    await screen.findByTestId('verification-banner');
    await userEvent.click(screen.getByRole('button', { name: 'Resend email' }));
    expect(await screen.findByText('Your account has no email address to verify.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Resend email/ })).toBeNull();
  });

  it('reads in Arabic with Western digits', async () => {
    await setLocale('ar');
    open('available');
    const banner = await screen.findByTestId('verification-banner');
    expect(banner).toHaveTextContent('2026-12-14');
    expect(banner.textContent).not.toMatch(/[٠-٩]/);
    expect(banner.textContent).toMatch(/7/);
    await setLocale('en');
  });
});
