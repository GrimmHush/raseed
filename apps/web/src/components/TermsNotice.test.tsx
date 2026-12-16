import { render, screen, waitFor } from '@testing-library/react';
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
import { bodyOf, callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { CANCELLED, meReply, sessionAs, sub } from '../test/subscriptionFixtures';
import { TermsNotice } from './TermsNotice';

const CURRENT = { terms: '2027-02', privacy: '2027-02', termsNoticeFrom: '2026-12-01', termsEffectiveFrom: '2027-02-01', material: true };
const status = (over: Record<string, unknown> = {}) => ({
  current: CURRENT, accepted: false, noticeFrom: '2026-12-01T00:00:00.000Z', effectiveFrom: '2027-02-01T00:00:00.000Z', mustAccept: false, material: true, cancelsAt: null, ...over,
});
const DORMANT = { current: null, accepted: false, noticeFrom: null, effectiveFrom: null, mustAccept: false, material: false, cancelsAt: null };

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

describe('TermsNotice (M17 O2, M17-r)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-16T09:00:00Z') });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('renders nothing while no version is published', async () => {
    const api = open('MANAGEMENT', DORMANT);
    await waitFor(() => expect(callsTo(api, '/legal/status').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-banner')).toBeNull();
    expect(screen.queryByTestId('terms-dialog')).toBeNull();
  });

  it.each([['a 403', () => reply(403, { code: 'FORBIDDEN' })], ['a network error', () => { throw new TypeError('Failed to fetch'); }]])(
    'renders nothing when the status read fails with %s',
    async (_name, fail) => {
      const api = open('MANAGEMENT', {}, { '/legal/status': fail as never });
      await waitFor(() => expect(callsTo(api, '/legal/status').length).toBeGreaterThan(0));
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByTestId('terms-banner')).toBeNull();
    },
  );

  it('shows the banner to MANAGEMENT inside the notice window, and the dialog opens from it', async () => {
    open('MANAGEMENT', status());
    expect(await screen.findByTestId('terms-banner')).toHaveTextContent('Terms 2027-02');
    expect(screen.getByTestId('terms-dialog').closest('dialog')).not.toHaveAttribute('open');
    await userEvent.click(screen.getByRole('button', { name: 'Review and accept' }));
    expect(screen.getByRole('dialog', { name: 'Updated Terms of Service and Privacy Policy' })).toBeInTheDocument();
    expect(screen.getByTestId('terms-dialog')).toHaveAttribute('data-blocking', 'false');
    expect(screen.getByRole('button', { name: 'Later' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Go to billing' })).toBeNull();
    expect(screen.queryByRole('link', { name: /terms/i })).toBeNull();
  });

  it('shows nothing to a STOREKEEPER and never asks for the status', async () => {
    const api = open('STOREKEEPER', status({ mustAccept: true }));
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

  it('shows nothing for a CANCELLED company, but a scheduled cancel keeps the banner', async () => {
    const api = open('MANAGEMENT', status({ mustAccept: true }), {}, '/', CANCELLED);
    await waitFor(() => expect(callsTo(api, '/legal/status').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-banner')).toBeNull();
    expect(screen.queryByTestId('terms-dialog')).toBeNull();
  });

  it('a CANCELLED company shows no banner on its first render, while the subscription is still loading (T7b)', async () => {
    const me = deferred<Reply>();
    const api = open('MANAGEMENT', status({ mustAccept: true }), { '/me': () => me.promise }, '/', CANCELLED);
    await waitFor(() => expect(callsTo(api, '/legal/status').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-banner')).toBeNull();
    expect(screen.queryByTestId('terms-dialog')).toBeNull();
    me.resolve(meReply(CANCELLED));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-banner')).toBeNull();
  });

  it('a manager with a scheduled cancel sees when the subscription ends and a Billing link, not "please accept" (O2)', async () => {
    open('MANAGEMENT', status({ cancelsAt: '2027-01-15T00:00:00.000Z' }));
    const banner = await screen.findByTestId('terms-banner');
    expect(banner).toHaveTextContent('Your subscription ends on 2027-01-15. The new terms do not apply to you.');
    expect(banner).not.toHaveTextContent(/accept|changing|Terms 2027-02/i);
    expect(screen.getByRole('link', { name: 'Go to billing' })).toHaveAttribute('href', '/settings/billing');
    expect(screen.queryByRole('button', { name: 'Review and accept' })).toBeNull();
    expect(screen.queryByTestId('terms-dialog')).toBeNull();
  });

  it('the scheduled-cancel banner also reads in Arabic with Western digits (O2)', async () => {
    await setLocale('ar');
    open('MANAGEMENT', status({ cancelsAt: '2027-01-15T00:00:00.000Z' }));
    const banner = await screen.findByTestId('terms-banner');
    expect(banner).toHaveTextContent('2027-01-15');
    expect(banner.textContent).not.toMatch(/[٠-٩]/);
    expect(banner).not.toHaveTextContent('Your subscription');
    await setLocale('en');
  });

  it('a scheduled cancel with a minor change keeps the ordinary banner (the minor terms apply to everyone)', async () => {
    open('MANAGEMENT', status({ cancelsAt: '2027-01-15T00:00:00.000Z', material: false }));
    expect(await screen.findByTestId('terms-banner')).toHaveTextContent('Terms 2027-02');
  });

  it('a scheduled cancel (ACTIVE until cancelsAt, full access) still shows the informational banner', async () => {
    // GET /me carries no `cancelsAt` (it is on the billing summary): to /me a scheduled cancel is an ACTIVE company
    // whose period end is the cancel date. Typed as MeSubscription so an invented field fails typecheck.
    const scheduled: MeSubscription = {
      status: 'ACTIVE', planId: 'PROFESSIONAL', interval: 'MONTHLY', trialEndsAt: null, periodEndsAt: '2027-01-15T00:00:00.000Z',
      graceEndsAt: null, daysLeft: 30, writable: true,
    };
    open('MANAGEMENT', status({ mustAccept: false }), {}, '/', scheduled);
    expect(await screen.findByTestId('terms-banner')).toBeInTheDocument();
    expect(screen.getByTestId('terms-dialog')).toHaveAttribute('data-blocking', 'false');
  });

  it('says it changed (not is changing) once the effective date has passed', async () => {
    open('MANAGEMENT', status({ effectiveFrom: '2026-12-10T00:00:00.000Z' }));
    expect(await screen.findByTestId('terms-banner')).toHaveTextContent('changed');
  });

  it('the server verdict wins: mustAccept shows the dialog even with a noticeFrom in the future', async () => {
    open('MANAGEMENT', status({ mustAccept: true, noticeFrom: '2027-06-01T00:00:00.000Z' }));
    expect(await screen.findByTestId('terms-dialog')).toHaveAttribute('data-blocking', 'true');
  });

  it('shows nothing before the notice window opens, and nothing once accepted', async () => {
    const early = open('MANAGEMENT', status({ noticeFrom: '2026-12-20T00:00:00.000Z' }));
    await waitFor(() => expect(callsTo(early, '/legal/status').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-banner')).toBeNull();
  });

  it('shows nothing once accepted', async () => {
    const api = open('MANAGEMENT', status({ accepted: true }));
    await waitFor(() => expect(callsTo(api, '/legal/status').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-banner')).toBeNull();
  });

  it('mustAccept opens a blocking dialog with the decline copy and a Billing link, and no Later', async () => {
    open('MANAGEMENT', status({ mustAccept: true }));
    const form = await screen.findByTestId('terms-dialog');
    expect(form).toHaveAttribute('data-blocking', 'true');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(form).toHaveTextContent('If you do not accept, you can cancel. On a monthly plan your subscription ends at the end of the month you have paid for, with no refund. On an annual plan we refund the whole months you have not started; contact support.');
    expect(screen.getByRole('link', { name: 'Go to billing' })).toHaveAttribute('href', '/settings/billing');
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
    // Escape cannot dismiss it.
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('does not block on the Billing page, so cancelling stays reachable', async () => {
    open('MANAGEMENT', status({ mustAccept: true }), {}, '/settings/billing');
    const banner = await screen.findByTestId('terms-banner');
    expect(banner).toBeInTheDocument();
    expect(screen.getByTestId('terms-dialog').closest('dialog')).not.toHaveAttribute('open');
  });

  it('keeps Accept off until the capacity has 2+ characters and the box is ticked, then sends the versions', async () => {
    const api = open('MANAGEMENT', status({ mustAccept: true }), { '/company/terms-acceptance': reply(200, status({ accepted: true })) });
    const u = userEvent.setup();
    const accept = await screen.findByRole('button', { name: 'Accept' });
    expect(accept).toBeDisabled();
    await u.type(screen.getByLabelText(/Your capacity/), ' D ');
    await u.click(screen.getByLabelText(/I confirm I am authorised to accept these terms for Nairobi Contractors Ltd/));
    expect(accept).toBeDisabled();
    await u.type(screen.getByLabelText(/Your capacity/), 'irector');
    expect(accept).toBeEnabled();
    await u.click(screen.getByLabelText(/I confirm I am authorised/));
    expect(accept).toBeDisabled();
    await u.click(screen.getByLabelText(/I confirm I am authorised/));
    await u.click(accept);
    await waitFor(() => expect(screen.queryByTestId('terms-banner')).toBeNull());
    expect(bodyOf(callsTo(api, '/company/terms-acceptance')[0])).toEqual({
      termsVersion: '2027-02', privacyVersion: '2027-02', capacity: 'D irector', authority: true,
    });
  });

  it('shows the error text for a 422 and keeps the dialog open', async () => {
    open('MANAGEMENT', status({ mustAccept: true }), { '/company/terms-acceptance': reply(422, { code: 'TERMS_NOT_ACCEPTED' }) });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Your capacity/), 'Owner');
    await u.click(screen.getByLabelText(/I confirm I am authorised/));
    await u.click(screen.getByRole('button', { name: 'Accept' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Tick the box to accept the Terms of Service and the Privacy Policy.');
    expect(screen.getByTestId('terms-dialog')).toBeInTheDocument();
  });

  it('reads in Arabic with Western digits', async () => {
    await setLocale('ar');
    open('MANAGEMENT', status());
    const banner = await screen.findByTestId('terms-banner');
    expect(banner).toHaveTextContent('2027-02');
    expect(banner.textContent).not.toMatch(/[٠-٩]/);
    await setLocale('en');
  });
});
