import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeSubscription } from '@raseed/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { LegalStatusProvider, resetBannerSeenForTests, useLegalStatus } from './shell/LegalStatus';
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
    resetBannerSeenForTests();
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

  it('no scheduled-cancel banner with no scheduled cancel, dormant or with a version published (no dialog any more, T5)', async () => {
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

/** M17c Task 3 (T3, C6): the banner for a new Terms version, managers only, from bannerFrom to bannerUntil. */
describe('the terms-change banner (M17c T3, C6)', () => {
  const COPY = "Our terms are changing on 2027-02-01. See what's changed. If you don't agree, you can cancel before 2027-02-01.";
  beforeEach(async () => {
    localStorage.clear();
    resetBannerSeenForTests();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-16T09:00:00Z') });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('a manager inside the window sees the T3 copy, a link to the version, a dismiss button; the impression is posted once', async () => {
    const api = open('MANAGEMENT', status({ cancelsAt: null }));
    const banner = await screen.findByTestId('terms-change-banner');
    expect(banner).toHaveTextContent(COPY);
    expect(screen.getByRole('link', { name: "See what's changed" })).toHaveAttribute('href', '/terms/2027-02-01');
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
    await waitFor(() => expect(callsTo(api, '/legal/banner-seen')).toHaveLength(1));
    expect(callsTo(api, '/legal/banner-seen')[0]![1]).toMatchObject({ method: 'POST' });
    expect(screen.queryByTestId('terms-banner')).toBeNull();
  });

  it('reads in Arabic with Western digits', async () => {
    await setLocale('ar');
    open('MANAGEMENT', status({ cancelsAt: null }));
    const banner = await screen.findByTestId('terms-change-banner');
    expect(banner).toHaveTextContent('ستتغير شروطنا في 2027-02-01. اطّلع على ما تغيّر. إذا لم توافق، يمكنك إلغاء اشتراكك قبل 2027-02-01.');
    expect(banner.textContent).not.toMatch(/[٠-٩]/);
    expect(screen.getByRole('button', { name: 'إخفاء' })).toBeInTheDocument();
    await setLocale('en');
  });

  it('the impression is posted once per page load, not on each route the shell remounts on', async () => {
    const api = stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'), '/me': meReply(sub()),
      '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
      '/legal/status': reply(200, status({ cancelsAt: null })),
    });
    render(
      <AuthProvider><OfflineProvider><SubscriptionProvider><LegalStatusProvider>
        <MemoryRouter>
          <Routes>
            <Route path="/" element={<><TermsNotice /><Link to="/b">to b</Link></>} />
            {/* A different wrapper, so TermsNotice really remounts on each change of route (as the shell does). */}
            <Route path="/b" element={<section><TermsNotice /><Link to="/">to a</Link></section>} />
          </Routes>
        </MemoryRouter>
      </LegalStatusProvider></SubscriptionProvider></OfflineProvider></AuthProvider>,
    );
    await screen.findByTestId('terms-change-banner');
    await userEvent.click(screen.getByRole('link', { name: 'to b' }));
    await userEvent.click(await screen.findByRole('link', { name: 'to a' }));
    await screen.findByRole('link', { name: 'to b' });
    expect(screen.getByTestId('terms-change-banner')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(callsTo(api, '/legal/banner-seen')).toHaveLength(1);
  });

  it('dismiss hides it at once and posts the dismissal; the cancel banner stays', async () => {
    const api = open('MANAGEMENT', status());
    await screen.findByTestId('terms-change-banner');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
    expect(screen.getByTestId('terms-banner')).toBeInTheDocument();
    await waitFor(() => expect(callsTo(api, '/legal/banner-dismiss')).toHaveLength(1));
    expect(callsTo(api, '/legal/banner-dismiss')[0]![1]).toMatchObject({ method: 'POST' });
  });

  it('a failed dismissal post still hides it for this page load', async () => {
    open('MANAGEMENT', status({ cancelsAt: null }), { '/legal/banner-dismiss': reply(500, { code: 'INTERNAL' }) });
    await screen.findByTestId('terms-change-banner');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
  });

  it.each([
    ['dismissed already (on any device)', status({ cancelsAt: null, dismissed: true })],
    ['dormant', DORMANT],
    ['before bannerFrom', status({ cancelsAt: null, bannerFrom: '2026-12-16T09:00:00.001Z' })],
    ['at bannerUntil', status({ cancelsAt: null, bannerUntil: '2026-12-16T09:00:00.000Z' })],
  ])('shows nothing and posts nothing when %s', async (_name, body) => {
    const api = open('MANAGEMENT', body);
    await waitFor(() => expect(callsTo(api, '/legal/status').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
    expect(callsTo(api, '/legal/banner-seen')).toHaveLength(0);
  });

  it('positive control for the window: one millisecond inside bannerUntil it shows', async () => {
    open('MANAGEMENT', status({ cancelsAt: null, bannerUntil: '2026-12-16T09:00:00.001Z' }));
    expect(await screen.findByTestId('terms-change-banner')).toBeInTheDocument();
  });

  // Fix round 1 (c1): from effectiveAt the change has happened: past tense, and no cancel line (there is nothing left to
  // cancel before). Before it, the owner's T3 copy verbatim (above).
  it('from effectiveAt until bannerUntil it reads in the past tense, with no cancel line', async () => {
    open('MANAGEMENT', status({ cancelsAt: null, effectiveAt: '2026-12-10T00:00:00.000Z', bannerUntil: '2026-12-24T00:00:00.000Z' }));
    const banner = await screen.findByTestId('terms-change-banner');
    expect(banner).toHaveTextContent("Our terms changed on 2026-12-10. See what's changed.");
    expect(banner).not.toHaveTextContent(/cancel/i);
    expect(screen.getByRole('link', { name: "See what's changed" })).toHaveAttribute('href', '/terms/2027-02-01');
  });

  it('exactly at effectiveAt it is already the past tense', async () => {
    open('MANAGEMENT', status({ cancelsAt: null, effectiveAt: '2026-12-16T09:00:00.000Z' }));
    expect(await screen.findByTestId('terms-change-banner')).toHaveTextContent("Our terms changed on 2026-12-16. See what's changed.");
  });

  it('the past tense reads in Arabic too', async () => {
    await setLocale('ar');
    open('MANAGEMENT', status({ cancelsAt: null, effectiveAt: '2026-12-10T00:00:00.000Z', bannerUntil: '2026-12-24T00:00:00.000Z' }));
    const banner = await screen.findByTestId('terms-change-banner');
    expect(banner).toHaveTextContent('تغيّرت شروطنا في 2026-12-10. اطّلع على ما تغيّر.');
    expect(banner.textContent).not.toContain('إلغاء');
    await setLocale('en');
  });

  // Fix round 1 (c6): a manager whose cancel is already scheduled is not told how to cancel.
  it('with a cancel scheduled, the terms banner leaves out the cancel line (en and ar)', async () => {
    open('MANAGEMENT', status());
    const banner = await screen.findByTestId('terms-change-banner');
    expect(banner.textContent).toBe("Our terms are changing on 2027-02-01. See what's changed.Dismiss");
    cleanup();
    await setLocale('ar');
    open('MANAGEMENT', status());
    const ar = await screen.findByTestId('terms-change-banner');
    expect(ar).toHaveTextContent('ستتغير شروطنا في 2027-02-01. اطّلع على ما تغيّر.');
    expect(ar.textContent).not.toContain('إلغاء');
    await setLocale('en');
  });

  it('"See what\'s changed" has the 44 px minimum target (M7)', async () => {
    open('MANAGEMENT', status({ cancelsAt: null }));
    await screen.findByTestId('terms-change-banner');
    expect(screen.getByRole('link', { name: "See what's changed" })).toHaveClass('min-h-11');
  });

  it('with a scheduled cancel too, both show, the scheduled-cancel banner first', async () => {
    open('MANAGEMENT', status());
    const change = await screen.findByTestId('terms-change-banner');
    const cancel = screen.getByTestId('terms-banner');
    expect(cancel.compareDocumentPosition(change) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a STOREKEEPER sees nothing and posts nothing', async () => {
    const api = open('STOREKEEPER', status({ cancelsAt: null }));
    await waitFor(() => expect(callsTo(api, '/sync/reference').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
    expect(callsTo(api, '/legal/banner-seen')).toHaveLength(0);
  });

  it('a CANCELLED company sees nothing, also while /me is still loading (T7b), and posts nothing', async () => {
    const me = deferred<Reply>();
    const api = open('MANAGEMENT', status({ cancelsAt: null }), { '/me': () => me.promise }, '/', CANCELLED);
    await settled(api);
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
    me.resolve(meReply(CANCELLED));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
    expect(callsTo(api, '/legal/banner-seen')).toHaveLength(0);
  });

  async function settled(api: ReturnType<typeof open>) {
    await waitFor(() => expect(callsTo(api, '/legal/status').length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
  }
});

/** Fix round 1 (M4): a status re-read that lands while the dismissal is still in flight does not bring the banner back. */
describe('dismissal survives a status reload (M4)', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetBannerSeenForTests();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-16T09:00:00Z') });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  function Reload() {
    const { reload } = useLegalStatus();
    return <button type="button" onClick={() => void reload()}>reload status</button>;
  }

  it('dismiss, then a reload answering dismissed: false (the POST not yet landed): the banner stays hidden', async () => {
    const post = deferred<Reply>();
    const api = stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'), '/me': meReply(sub()),
      '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
      '/legal/status': reply(200, status({ cancelsAt: null })),
      '/legal/banner-dismiss': () => post.promise,
    });
    render(
      <AuthProvider><OfflineProvider><SubscriptionProvider><LegalStatusProvider>
        <MemoryRouter><TermsNotice /><Reload /></MemoryRouter>
      </LegalStatusProvider></SubscriptionProvider></OfflineProvider></AuthProvider>,
    );
    await screen.findByTestId('terms-change-banner');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'reload status' }));
    await waitFor(() => expect(callsTo(api, '/legal/status')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
    post.resolve(reply(204));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('terms-change-banner')).toBeNull();
  });

  it('a newer version after the reload shows its own banner (the local dismissal is per version)', async () => {
    let version = '2027-02-01';
    const api = stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'), '/me': meReply(sub()),
      '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
      '/legal/status': () => reply(200, status({ cancelsAt: null, current: version })),
    });
    render(
      <AuthProvider><OfflineProvider><SubscriptionProvider><LegalStatusProvider>
        <MemoryRouter><TermsNotice /><Reload /></MemoryRouter>
      </LegalStatusProvider></SubscriptionProvider></OfflineProvider></AuthProvider>,
    );
    await screen.findByTestId('terms-change-banner');
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    version = '2027-02-02';
    await userEvent.click(screen.getByRole('button', { name: 'reload status' }));
    await waitFor(() => expect(callsTo(api, '/legal/status')).toHaveLength(2));
    expect(await screen.findByTestId('terms-change-banner')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "See what's changed" })).toHaveAttribute('href', '/terms/2027-02-02');
  });
});
