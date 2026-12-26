import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import enBilling from '../../locales/en/billing.json';
import { bodyOf, reply } from '../../test/stubApi';
import { ACTIVE, card, openPaddleBilling, postsTo, previewOf } from '../../test/paddleBillingFixtures';

const PREVIEW = '/billing/paddle/change/preview';
const CHANGE = '/billing/paddle/change';
const YEARLY = { ...ACTIVE, interval: 'ANNUAL' };
const button = (name: string) => screen.findByRole('button', { name });

const open = (subscription: Record<string, unknown>, preview = previewOf(), over: Parameters<typeof card>[0] = {}) =>
  openPaddleBilling(subscription, { subscription: card(over), payments: [] }, { handlers: { [PREVIEW]: reply(200, preview), [CHANGE]: reply(200, { changed: true }) } });

async function choose(period: 'Monthly' | 'Annual') {
  const u = userEvent.setup();
  await u.click(await button('Change plan'));
  await u.click(await screen.findByRole('radio', { name: period }));
  return u;
}

beforeEach(async () => {
  localStorage.clear();
  await initI18n();
  await setLocale('en');
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('changing the billing period (D-227)', () => {
  it('opens on the period paid for now, with upgrade and downgrade as before', async () => {
    open(YEARLY);
    await userEvent.setup().click(await button('Change plan'));
    expect(screen.getByRole('radio', { name: 'Annual' })).toBeChecked();
    expect(screen.getByTestId('plan-ENTERPRISE')).toHaveTextContent('$2,300 per year');
    expect(await button('Upgrade to Enterprise')).toBeEnabled();
    expect(screen.queryByTestId('interval-note')).not.toBeInTheDocument();
  });

  it('monthly to annual, with a bigger plan: says the year starts today, shows the charge, then asks for both at once', async () => {
    const mock = open(ACTIVE, previewOf({ nextBilledAt: '2027-12-01T09:00:00.000Z' }));
    const u = await choose('Annual');
    expect(screen.getByTestId('interval-note')).toHaveTextContent(enBilling.change.note_ANNUAL);
    expect(await button('Switch to Professional, billed annually')).toHaveTextContent('Switch to annual');
    await u.click(await button('Switch to Enterprise, billed annually'));
    expect(await screen.findByText(enBilling.change.chargedYear)).toBeInTheDocument();
    expect(screen.getByTestId('charge-today')).toHaveTextContent('$52.26');
    await u.click(await button('Confirm and pay'));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.donePaid);
    const change = { kind: 'PLAN', planId: 'ENTERPRISE', interval: 'ANNUAL' };
    expect(bodyOf(postsTo(mock, PREVIEW)[0])).toEqual(change);
    expect(bodyOf(postsTo(mock, CHANGE)[0])).toEqual({ ...change, nextBilledAt: '2027-12-01T09:00:00.000Z' });
  });

  it('annual to monthly: on the same plan only, nothing charged today, and from when it starts', async () => {
    const mock = open(YEARLY, previewOf({ netMinor: 0, taxMinor: 0, totalMinor: 0, nextTotalMinor: 16240, atRenewal: true }));
    const u = await choose('Monthly');
    expect(screen.getByTestId('interval-note')).toHaveTextContent('Monthly billing starts when your paid year ends, on 2026-12-30.');
    expect(screen.queryByRole('button', { name: /Enterprise|Basic/ })).not.toBeInTheDocument();
    await u.click(await button('Switch Professional to monthly billing'));
    expect(await screen.findByText(enBilling.change.nothingNow)).toBeInTheDocument();
    expect(screen.getByTestId('charge-next')).toHaveTextContent('From 2026-12-30 your card is charged $162.40 each month, tax included.');
    expect(screen.queryByTestId('charge-today')).not.toBeInTheDocument();
    await u.click(await button('Confirm change'));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.doneAtRenewal);
    expect(bodyOf(postsTo(mock, CHANGE)[0])).toMatchObject({ planId: 'PROFESSIONAL', interval: 'MONTHLY' });
  });

  it('while monthly waits for the renewal: the page says so, and annual can be kept', async () => {
    const mock = open(YEARLY, previewOf({ totalMinor: 0, atRenewal: true }), { nextInterval: 'MONTHLY' });
    expect(await screen.findByTestId('billing-next-payment')).toHaveTextContent('Your paid year ends on 2026-12-30. Monthly billing starts then');
    const u = await choose('Annual');
    expect(screen.getByTestId('interval-note')).toHaveTextContent('You move to monthly billing on 2026-12-30.');
    await u.click(await button('Keep annual billing for Professional'));
    await waitFor(() => expect(bodyOf(postsTo(mock, PREVIEW)[0])).toEqual({ kind: 'PLAN', planId: 'PROFESSIONAL', interval: 'ANNUAL' }));
    expect(await screen.findByTestId('charge-next')).toHaveTextContent('for the next year');
    await u.click(await button('Confirm change'));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.doneKeptAnnual);
  });

  it('while nothing can be changed, the buttons are off and no charge is promised', async () => {
    open(ACTIVE, previewOf(), { status: 'past_due' });
    await choose('Annual');
    expect(await button('Switch to Professional, billed annually')).toBeDisabled();
    expect(screen.queryByTestId('interval-note')).not.toBeInTheDocument();
  });
});
