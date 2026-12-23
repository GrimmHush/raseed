import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import enBilling from '../../locales/en/billing.json';
import { callsTo, reply } from '../../test/stubApi';
import { ACTIVE, TRIAL, card, openPaddleBilling, summaryOf } from '../../test/paddleBillingFixtures';
import { GRACE_3 } from '../../test/subscriptionFixtures';

const NO_CARD = { subscription: null, payments: [] };
const LIVE = { subscription: card(), payments: [] };
const PAID = { entry: '/settings/billing?paid=1' };
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('back from the checkout page (?paid=1)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    // Only the poll's own timer: a faked setTimeout strands the local store's work between tests.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'], shouldAdvanceTime: true });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('waits for the webhook, then shows the subscription and reads /me again; nothing offers a second payment meanwhile', async () => {
    let settled = false;
    const mock = openPaddleBilling(TRIAL, NO_CARD, {
      ...PAID,
      handlers: { '/billing/summary': () => reply(200, settled ? summaryOf(ACTIVE, LIVE) : summaryOf(TRIAL, NO_CARD)) },
    });
    expect(await screen.findByText(enBilling.paid.confirming)).toHaveAttribute('role', 'status');
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(/^\/settings\/billing$/));
    expect(screen.queryByRole('button', { name: /^Subscribe/ })).not.toBeInTheDocument();
    const reads = callsTo(mock, '/billing/summary').length;
    const meBefore = callsTo(mock, '/me').length;
    await pass(3000);
    expect(callsTo(mock, '/billing/summary').length).toBeGreaterThan(reads);
    expect(screen.getByText(enBilling.paid.confirming)).toBeInTheDocument();

    settled = true;
    await pass(3000);
    expect(await screen.findByText(enBilling.paid.confirmed)).toBeInTheDocument();
    expect(screen.getByTestId('billing-status')).toHaveTextContent('Active');
    expect(callsTo(mock, '/me').length).toBeGreaterThan(meBefore);
    const after = callsTo(mock, '/billing/summary').length;
    await pass(30_000);
    expect(callsTo(mock, '/billing/summary')).toHaveLength(after);
  });

  it('gives up after 3 minutes and says it may take longer', async () => {
    const mock = openPaddleBilling(TRIAL, NO_CARD, PAID);
    await screen.findByText(enBilling.paid.confirming);
    await pass(170_000);
    expect(screen.getByText(enBilling.paid.confirming)).toBeInTheDocument();
    await pass(20_000);
    expect(screen.getByText(enBilling.paid.timeout)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Subscribe/ })).not.toBeInTheDocument();
    const after = callsTo(mock, '/billing/summary').length;
    await pass(30_000);
    expect(callsTo(mock, '/billing/summary')).toHaveLength(after);
  });

  it('a subscription already live and ACTIVE (a card change): says so and does not poll', async () => {
    const mock = openPaddleBilling(ACTIVE, LIVE, PAID);
    expect(await screen.findByText(enBilling.paid.received)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(/^\/settings\/billing$/));
    await pass(10_000);
    expect(callsTo(mock, '/billing/summary')).toHaveLength(1);
  });

  it('an overdue renewal just paid is waited for, without the failed-payment notice', async () => {
    openPaddleBilling({ ...GRACE_3, planId: 'PROFESSIONAL' }, { subscription: card({ status: 'past_due' }), payments: [] }, PAID);
    expect(await screen.findByText(enBilling.paid.confirming)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Update card/ })).not.toBeInTheDocument();
  });

  it('without the parameter nothing is said', async () => {
    openPaddleBilling(ACTIVE, LIVE);
    await screen.findByTestId('billing-status');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
