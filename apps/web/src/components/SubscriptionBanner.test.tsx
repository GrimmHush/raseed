import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { useSubscription } from '../auth/useSubscription';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { referenceData } from '../test/offlineFixtures';
import { reply, stubApi } from '../test/stubApi';
import { CANCELLED, GRACE_3, READ_ONLY, TRIAL_2, meReply, sessionAs, sub } from '../test/subscriptionFixtures';
import { SubscriptionBanner } from './SubscriptionBanner';

/** Shows the status the provider holds, so a test can prove /me arrived before asserting the banner is absent. */
function Loaded() {
  const { subscription } = useSubscription();
  return subscription ? <p data-testid="loaded">{subscription.status}</p> : null;
}

function open(subscription: unknown, role = 'MANAGEMENT') {
  stubApi({
    '/auth/refresh': sessionAs(role), '/me': meReply(subscription),
    '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
  });
  return render(
    <AuthProvider><OfflineProvider><SubscriptionProvider>
      <MemoryRouter><SubscriptionBanner /><Loaded /></MemoryRouter>
    </SubscriptionProvider></OfflineProvider></AuthProvider>,
  );
}

const OTHER_ROLES = ['STOREKEEPER', 'STORES_MANAGER', 'ACCOUNTANT'];

describe('SubscriptionBanner (D-054)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('says nothing while ACTIVE, or while a trial has more than 2 days left', async () => {
    open(sub());
    expect(await screen.findByTestId('loaded')).toHaveTextContent('ACTIVE');
    expect(screen.queryByTestId('subscription-banner')).not.toBeInTheDocument();
  });

  it('says nothing for a trial with 3 days left', async () => {
    open(sub({ status: 'TRIALING', daysLeft: 3 }));
    expect(await screen.findByTestId('loaded')).toHaveTextContent('TRIALING');
    expect(screen.queryByTestId('subscription-banner')).not.toBeInTheDocument();
  });

  // D-096: the countdown is a buying prompt, and only management can buy. The others lose nothing yet.
  it('trial countdown shows to MANAGEMENT only', async () => {
    const shown = open(TRIAL_2, 'MANAGEMENT');
    expect(await screen.findByText('Trial ends in 2 days')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to billing' })).toHaveAttribute('href', '/settings/billing');
    shown.unmount();
    for (const role of OTHER_ROLES) {
      const view = open(TRIAL_2, role);
      // The same trial reached the provider; the banner chose to say nothing.
      expect(await screen.findByTestId('loaded')).toHaveTextContent('TRIALING');
      expect(screen.queryByTestId('subscription-banner')).not.toBeInTheDocument();
      view.unmount();
    }
  });

  // Grace and read-only change what every user can do, so every role is told.
  it('grace and read-only show to every role', async () => {
    for (const role of ['MANAGEMENT', ...OTHER_ROLES]) {
      for (const [subscription, text] of [
        [GRACE_3, 'Payment overdue: read-only in 3 days'],
        [READ_ONLY, 'Your subscription has expired: the app is read-only.'],
        [CANCELLED, 'Your subscription is cancelled: the app is read-only.'],
      ] as const) {
        localStorage.clear();
        const view = open(subscription, role);
        expect(await screen.findByText(text)).toBeInTheDocument();
        expect(screen.getByTestId('subscription-banner')).toHaveAttribute('data-tone', 'danger');
        view.unmount();
      }
    }
  });

  it('warns when a trial has 2 days left, in the singular at 1', async () => {
    open(TRIAL_2);
    expect(await screen.findByText('Trial ends in 2 days')).toBeInTheDocument();
    expect(screen.getByTestId('subscription-banner')).toHaveAttribute('data-tone', 'warning');
    expect(screen.getByTestId('subscription-banner')).toHaveClass('bg-warning-50', 'text-warning-700');
  });

  it('uses the singular for one day', async () => {
    open(sub({ status: 'TRIALING', daysLeft: 1 }));
    expect(await screen.findByText('Trial ends in 1 day')).toBeInTheDocument();
  });

  it('is red for GRACE with the days left, and can be dismissed', async () => {
    const u = userEvent.setup();
    open(GRACE_3);
    expect(await screen.findByText('Payment overdue: read-only in 3 days')).toBeInTheDocument();
    expect(screen.getByTestId('subscription-banner')).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByTestId('subscription-banner')).toHaveClass('bg-danger-50', 'text-danger-700');
    await u.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('subscription-banner')).not.toBeInTheDocument();
  });

  it('keeps a GRACE dismissal for the company day only, counted in the /me zone', async () => {
    const u = userEvent.setup();
    // 21:30 UTC on the 4th is already the 5th in Nairobi.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T21:30:00.000Z'));
    const first = open(GRACE_3);
    await u.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(Object.keys(localStorage).filter((k) => k.includes('2026-12-05'))).toHaveLength(1);
    first.unmount();

    // Same company day, a fresh mount: still dismissed.
    vi.setSystemTime(new Date('2026-12-04T22:30:00.000Z'));
    const same = open(GRACE_3);
    await waitFor(() => expect(screen.queryByTestId('subscription-banner')).not.toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('subscription-banner')).not.toBeInTheDocument();
    same.unmount();

    // The next company day: back.
    vi.setSystemTime(new Date('2026-12-05T22:30:00.000Z'));
    open(GRACE_3);
    expect(await screen.findByText('Payment overdue: read-only in 3 days')).toBeInTheDocument();
  });

  it.each([
    ['READ_ONLY', READ_ONLY, 'Your subscription has expired: the app is read-only.'],
    ['CANCELLED', CANCELLED, 'Your subscription is cancelled: the app is read-only.'],
  ])('is red and not dismissible in %s', async (_name, subscription, text) => {
    open(subscription);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByTestId('subscription-banner')).toHaveAttribute('data-tone', 'danger');
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });

  it('offers management a link to billing', async () => {
    open(READ_ONLY, 'MANAGEMENT');
    const link = await screen.findByRole('link', { name: 'Go to billing' });
    expect(link).toHaveAttribute('href', '/settings/billing');
    expect(screen.queryByText('Ask your manager')).not.toBeInTheDocument();
  });

  it.each(['STOREKEEPER', 'STORES_MANAGER'])('tells %s to ask their manager, with no link', async (role) => {
    open(READ_ONLY, role);
    expect(await screen.findByText('Ask your manager')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Go to billing' })).not.toBeInTheDocument();
  });
});
