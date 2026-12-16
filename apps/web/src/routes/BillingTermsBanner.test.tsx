import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { LegalStatusProvider } from '../components/shell/LegalStatus';
import { initI18n, setLocale } from '../i18n';
import { OfflineProvider } from '../offline/OfflineProvider';
import { referenceData } from '../test/offlineFixtures';
import { reply, stubApi } from '../test/stubApi';
import { meReply, sessionAs, sub } from '../test/subscriptionFixtures';
import { Billing } from './Billing';

// M17b fix round 1: a cancel or an undo on Billing re-reads the terms status, so the banner follows without a re-login.
const CURRENT = { terms: '2027-02', privacy: '2027-02', termsNoticeFrom: '2026-12-01', termsEffectiveFrom: '2027-02-01', material: true };
const legal = (over: Record<string, unknown> = {}) => ({
  current: CURRENT, accepted: false, noticeFrom: '2026-12-01T00:00:00.000Z', effectiveFrom: '2027-02-01T00:00:00.000Z',
  mustAccept: true, material: true, cancelsAt: null, ...over,
});
const PLAN = { id: 'PROFESSIONAL', monthlyPriceKes: 12000, annualPriceKes: 120000, maxProjects: 10, seatsPerProject: 5, extraSeatPriceKes: 400, extraProjectPriceKes: 5000, monthlyPriceUsd: 140, annualPriceUsd: 1400, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 };
const ACTIVE = sub({ planId: 'PROFESSIONAL' });
const summary = (cancelsAt: string | null) => ({
  subscription: { ...ACTIVE, cancelledAt: cancelsAt ? '2026-12-02T08:00:00.000Z' : null, cancelsAt, exportRequestedAt: null, exportUsed: false, extraProjects: 0 },
  plan: PLAN, usage: { projects: { used: 0, max: 10 }, seats: [] }, openInvoices: [],
});
const CANCELS_AT = '2026-12-30T00:00:00.000Z';

function open(initiallyCancelled: boolean) {
  let cancelled = initiallyCancelled;
  stubApi({
    '/auth/refresh': sessionAs('MANAGEMENT'), '/me': meReply(ACTIVE),
    '/sync/reference': reply(200, referenceData()), '/sync/commands': reply(200, { results: [] }),
    '/billing/plans': reply(200, { plans: [PLAN] }),
    '/billing/summary': () => reply(200, summary(cancelled ? CANCELS_AT : null)),
    '/billing/invoices': reply(200, { invoices: [], nextCursor: null }),
    '/billing/cancel/undo': () => { cancelled = false; return reply(200, summary(null)); },
    '/billing/cancel': () => { cancelled = true; return reply(200, summary(CANCELS_AT)); },
    '/legal/status': () => reply(200, cancelled ? legal({ mustAccept: false, cancelsAt: CANCELS_AT }) : legal()),
  });
  render(
    <AuthProvider><OfflineProvider><SubscriptionProvider><LegalStatusProvider>
      <MemoryRouter initialEntries={['/settings/billing']}>
        <Routes><Route path="/settings/billing" element={<Billing />} /></Routes>
      </MemoryRouter>
    </LegalStatusProvider></SubscriptionProvider></OfflineProvider></AuthProvider>,
  );
}

describe('Billing and the terms banner (M17b O2)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-16T09:00:00Z') });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  it('a manager who declines and cancels on Billing sees the leaving banner at once', async () => {
    open(false);
    const u = userEvent.setup();
    expect(await screen.findByTestId('terms-banner')).toHaveTextContent('Please review and accept');
    await u.type(await screen.findByLabelText(/Type .*Nairobi Contractors Ltd.* to confirm/), 'Nairobi Contractors Ltd');
    await u.click(screen.getByRole('button', { name: 'Cancel subscription' }));
    await waitFor(() => expect(screen.getByTestId('terms-banner')).toHaveTextContent('Your subscription ends on 2026-12-30. The new terms do not apply to you.'));
    expect(screen.queryByRole('button', { name: 'Review and accept' })).toBeNull();
  });

  it('undoing the cancel brings the ordinary banner back', async () => {
    open(true);
    const u = userEvent.setup();
    expect(await screen.findByTestId('terms-banner')).toHaveTextContent('The new terms do not apply to you');
    await u.click(await screen.findByRole('button', { name: 'Undo cancellation' }));
    await waitFor(() => expect(screen.getByTestId('terms-banner')).toHaveTextContent('Please review and accept'));
  });
});
