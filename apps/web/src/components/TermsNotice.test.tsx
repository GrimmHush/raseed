import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeSubscription } from '@raseed/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { LegalStatusProvider } from './shell/LegalStatus';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { referenceData } from '../test/offlineFixtures';
import { callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { CANCELLED, meReply, sessionAs, sub } from '../test/subscriptionFixtures';
import { TermsNotice } from './TermsNotice';

const CANCELS_AT = '2027-01-15T00:00:00.000Z';
const status = (over: Record<string, unknown> = {}) => ({
  current: '2027-02-01', effectiveAt: '2027-02-01T00:00:00.000Z', bannerFrom: '2026-12-01T00:00:00.000Z', bannerUntil: '2027-02-15T00:00:00.000Z',
  dismissed: false, cancelsAt: CANCELS_AT, ...over,
});
const DORMANT = { current: null, effectiveAt: null, bannerFrom: null, bannerUntil: null, dismissed: false, cancelsAt: null };

function open(role: string, body: unknown, extra: Record<string, unknown> = {}, path = '/', subscription: unknown = sub()) {
  const api = stubApi({
    '/auth/refresh': sessionAs(role), '/me': meReply(subscription),
    '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
    '/legal/status': reply(200, body),
    ...extra,
  });
  render(
    <AuthProvider><OfflineProvider><SubscriptionProvider><LegalStatusProvider>
      <MemoryRouter initialEntries={[path]}><TermsNotice /></MemoryRouter>
    </LegalStatusProvider></SubscriptionProvider></OfflineProvider></AuthProvider>,
  );
  return api;
}

describe('TermsNotice (M17c T5, T7)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-16T09:00:00Z') });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  async function settled(api: ReturnType<typeof open>) {
    await waitFor(() => expect(callsTo(api, '/legal/status').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
  }

  it('renders nothing with no scheduled cancel, dormant or with a version published (no dialog any more, T5)', async () => {
    for (const body of [DORMANT, status({ cancelsAt: null })]) {
      const api = open('MANAGEMENT', body);
      await settled(api);
      expect(screen.queryByTestId('terms-banner')).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('button', { name: /accept/i })).toBeNull();
      cleanup();
    }
  });

  it.each([['a 403', () => reply(403, { code: 'FORBIDDEN' })], ['a network error', () => { throw new TypeError('Failed to fetch'); }]])(
    'renders nothing when the status read fails with %s',
    async (_name, fail) => {
      const api = open('MANAGEMENT', {}, { '/legal/status': fail as never });
      await settled(api);
      expect(screen.queryByTestId('terms-banner')).toBeNull();
    },
  );

  it('a manager with a scheduled cancel sees when the subscription ends, the T7 copy and a Billing link', async () => {
    open('MANAGEMENT', status());
    const banner = await screen.findByTestId('terms-banner');
    expect(banner).toHaveTextContent('Your subscription ends on 2027-01-15. If you renew, the terms in effect at that time will apply.');
    expect(screen.getByRole('link', { name: 'Go to billing' })).toHaveAttribute('href', '/settings/billing');
  });

  it('the scheduled-cancel banner reads in Arabic with Western digits (T7)', async () => {
    await setLocale('ar');
    open('MANAGEMENT', status({ current: null }));
    const banner = await screen.findByTestId('terms-banner');
    expect(banner).toHaveTextContent('ينتهي اشتراكك في 2027-01-15. إذا جددت، تسري عليك الشروط المعمول بها وقتها.');
    expect(banner.textContent).not.toMatch(/[٠-٩]/);
    await setLocale('en');
  });

  it('shows nothing to a STOREKEEPER and never asks for the status', async () => {
    const api = open('STOREKEEPER', status());
    // Positive control: the session has loaded (the offline layer read its reference data) before we assert silence.
    await waitFor(() => expect(callsTo(api, '/sync/reference').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-banner')).toBeNull();
    expect(callsTo(api, '/legal/status')).toHaveLength(0);
  });

  it('reads the status once across route changes, with no pop-in', async () => {
    const api = stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'), '/me': meReply(sub()),
      '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
      '/legal/status': reply(200, status()),
    });
    render(
      <AuthProvider><OfflineProvider><SubscriptionProvider><LegalStatusProvider>
        <MemoryRouter>
          <Routes>
            <Route path="/" element={<><TermsNotice /><Link to="/b">to b</Link></>} />
            <Route path="/b" element={<><TermsNotice /><p>page b</p></>} />
          </Routes>
        </MemoryRouter>
      </LegalStatusProvider></SubscriptionProvider></OfflineProvider></AuthProvider>,
    );
    await screen.findByTestId('terms-banner');
    await userEvent.click(screen.getByRole('link', { name: 'to b' }));
    expect(await screen.findByText('page b')).toBeInTheDocument();
    expect(screen.getByTestId('terms-banner')).toBeInTheDocument();
    expect(callsTo(api, '/legal/status')).toHaveLength(1);
  });

  it('shows nothing for a CANCELLED company', async () => {
    const api = open('MANAGEMENT', status(), {}, '/', CANCELLED);
    await settled(api);
    expect(screen.queryByTestId('terms-banner')).toBeNull();
  });

  it('a CANCELLED company shows no banner on its first render, while the subscription is still loading (T7b)', async () => {
    const me = deferred<Reply>();
    const api = open('MANAGEMENT', status(), { '/me': () => me.promise }, '/', CANCELLED);
    await settled(api);
    expect(screen.queryByTestId('terms-banner')).toBeNull();
    me.resolve(meReply(CANCELLED));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-banner')).toBeNull();
  });

  it('a scheduled cancel is an ACTIVE company to /me (no cancelsAt there): the banner shows', async () => {
    // Typed as MeSubscription so an invented field fails typecheck.
    const scheduled: MeSubscription = {
      status: 'ACTIVE', planId: 'PROFESSIONAL', interval: 'MONTHLY', trialEndsAt: null, periodEndsAt: CANCELS_AT,
      graceEndsAt: null, daysLeft: 30, writable: true,
    };
    open('MANAGEMENT', status(), {}, '/', scheduled);
    expect(await screen.findByTestId('terms-banner')).toBeInTheDocument();
  });
});
