import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import enBilling from '../../locales/en/billing.json';
import { bodyOf, reply } from '../../test/stubApi';
import { ACTIVE, card, laterOf, openPaddleBilling, postsTo, previewOf, previews } from '../../test/paddleBillingFixtures';

const PREVIEW = '/billing/paddle/change/preview';
const CHANGE = '/billing/paddle/change';
const YEARLY = { ...ACTIVE, interval: 'ANNUAL' };
const button = (name: string) => screen.findByRole('button', { name });

const open = (subscription: Record<string, unknown>, preview: ReturnType<typeof previewOf> | null = null, over: Parameters<typeof card>[0] = {}) =>
  openPaddleBilling(subscription, { subscription: card(over), payments: [] }, { handlers: { [PREVIEW]: preview ? reply(200, preview) : previews, [CHANGE]: reply(200, { changed: true }) } });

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

  it('only the billing period paid for has a current plan', async () => {
    open(ACTIVE);
    const u = await choose('Annual');
    expect(screen.queryByText('Current plan')).not.toBeInTheDocument();
    await u.click(screen.getByRole('radio', { name: 'Monthly' }));
    expect(screen.getByTestId('plan-PROFESSIONAL')).toHaveTextContent('Current plan');
  });

  it('monthly to annual on the same plan: starts when the paid month ends, nothing charged today', async () => {
    const mock = open(ACTIVE);
    const u = await choose('Annual');
    expect(screen.getByTestId('interval-note')).toHaveTextContent('Annual billing starts when your paid month ends, on 2026-12-30.');
    expect(await button('Switch to Professional, billed annually')).toHaveTextContent('Switch to annual');
    await u.click(await button('Switch to Professional, billed annually'));
    expect(await screen.findByText(enBilling.change.nothingNow)).toBeInTheDocument();
    await u.click(await button('Confirm change'));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.doneAtRenewal);
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([{ kind: 'PLAN', planId: 'PROFESSIONAL', interval: 'ANNUAL', nextBilledAt: previewOf().nextBilledAt }]);
  });

  it('a bigger plan and annual together: the plan can start now, or both can wait', async () => {
    const mock = open(ACTIVE);
    const u = await choose('Annual');
    await u.click(await button('Switch to Enterprise, billed annually'));
    expect(await screen.findByTestId('charge-today')).toHaveTextContent('$52.26');
    await u.click(await button('Confirm and pay'));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.donePaid);
    const change = { kind: 'PLAN', planId: 'ENTERPRISE', interval: 'ANNUAL' };
    expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([{ ...change, when: 'NOW' }, { ...change, when: 'RENEWAL' }]);
    expect(bodyOf(postsTo(mock, CHANGE)[0])).toEqual({ ...change, when: 'NOW', nextBilledAt: previewOf().nextBilledAt });
  });

  it('annual to monthly: nothing charged today, and from when it starts', async () => {
    const mock = open(YEARLY, laterOf({ nextTotalMinor: 16240 }));
    const u = await choose('Monthly');
    expect(screen.getByTestId('interval-note')).toHaveTextContent('Monthly billing starts when your paid year ends, on 2026-12-30.');
    await u.click(await button('Switch to Professional, billed monthly'));
    expect(await screen.findByTestId('charge-next')).toHaveTextContent('On 2026-12-30 your card is charged $162.40, tax included.');
    expect(screen.queryByTestId('charge-today')).not.toBeInTheDocument();
    await u.click(await button('Confirm change'));
    expect(bodyOf(postsTo(mock, CHANGE)[0])).toMatchObject({ planId: 'PROFESSIONAL', interval: 'MONTHLY' });
  });

  it('while monthly waits for the renewal: the page says so, and annual can be kept', async () => {
    const next = { planId: 'PROFESSIONAL' as const, interval: 'MONTHLY' as const, extraProjects: 0, extraSeats: 0, seats: [] };
    const mock = open(YEARLY, null, { next });
    expect(await screen.findByTestId('next-changes')).toHaveTextContent('You are billed monthly');
    const u = await choose('Annual');
    await u.click(await button('Keep Professional'));
    await waitFor(() => expect(bodyOf(postsTo(mock, PREVIEW)[0])).toEqual({ kind: 'PLAN', planId: 'PROFESSIONAL', interval: 'ANNUAL' }));
  });

  it('while nothing can be changed, the buttons are off and no start is promised', async () => {
    open(ACTIVE, null, { status: 'past_due' });
    await choose('Annual');
    expect(await button('Switch to Professional, billed annually')).toBeDisabled();
    expect(screen.queryByTestId('interval-note')).not.toBeInTheDocument();
  });
});
