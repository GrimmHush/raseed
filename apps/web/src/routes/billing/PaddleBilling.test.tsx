import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import arBilling from '../../locales/ar/billing.json';
import enBilling from '../../locales/en/billing.json';
import { bodyOf, reply } from '../../test/stubApi';
import { ACTIVE, PAYMENT, TRIAL, card, openPaddleBilling, payment, postsTo, stubAssign, summaryOf } from '../../test/paddleBillingFixtures';
import { CANCELLED, GRACE_3, READ_ONLY } from '../../test/subscriptionFixtures';

const NO_CARD = { subscription: null, payments: [] };
const WITH_CARD = { subscription: card(), payments: [] };
const pro = (s: Record<string, unknown>) => ({ ...s, planId: 'PROFESSIONAL' });
const URL_REPLY = reply(200, { url: 'https://pay.example/pay?_ptxn=txn_1' });
const button = (name: string | RegExp) => screen.findByRole('button', { name });

beforeEach(async () => {
  localStorage.clear();
  await initI18n();
  await setLocale('en');
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('subscribing', () => {
  it('a trial: says what subscribing means, and opens the checkout for the chosen plan and interval', async () => {
    const assign = stubAssign();
    const mock = openPaddleBilling(TRIAL, NO_CARD, { handlers: { '/billing/paddle/checkout': URL_REPLY } });
    const u = userEvent.setup();
    const subscribe = await button('Subscribe to Basic');
    expect(screen.getByText(enBilling.subscribe.trialKept)).toBeInTheDocument();
    expect(screen.getByText(enBilling.subscribe.renews)).toBeInTheDocument();
    expect(screen.getByText(enBilling.subscribe.seller)).toBeInTheDocument();
    await u.selectOptions(screen.getByLabelText('Billing period'), 'ANNUAL');
    await u.click(subscribe);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example/pay?_ptxn=txn_1'));
    expect(bodyOf(postsTo(mock, '/billing/paddle/checkout')[0])).toEqual({ planId: 'BASIC', interval: 'ANNUAL' });
  });

  it('prices are in USD only; an annual choice shows add-ons for 12 months', async () => {
    openPaddleBilling(TRIAL, NO_CARD);
    const row = (await screen.findByRole('table', { name: 'Plans' })).querySelector('tbody tr') as HTMLElement;
    expect(within(row).getAllByRole('cell').slice(0, 6).map((c) => c.textContent)).toEqual(['$75', '$750', '2', '3', '$15 per month', '$40 per month']);
    await userEvent.setup().selectOptions(screen.getByLabelText('Billing period'), 'ANNUAL');
    expect(within(row).getAllByRole('cell')[4]).toHaveTextContent('$15 per month$180 per year');
    expect(screen.getByText(enBilling.addOnPrice.annualNote)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/KES|M-Pesa/);
  });

  it('a trial can still move to another plan, free', async () => {
    const mock = openPaddleBilling(TRIAL, NO_CARD, { handlers: { '/billing/plan': reply(200, summaryOf({ ...TRIAL, planId: 'BASIC' }, NO_CARD)) } });
    await userEvent.setup().click(await button('Switch the trial to Basic, free'));
    await waitFor(() => expect(screen.getByTestId('billing-plan')).toHaveTextContent('Basic'));
    expect(bodyOf(postsTo(mock, '/billing/plan')[0])).toEqual({ planId: 'BASIC' });
  });

  it.each([['READ_ONLY', READ_ONLY], ['CANCELLED', CANCELLED]])('%s: subscribing stays open, with no word about trial days', async (_status, state) => {
    openPaddleBilling(pro(state), NO_CARD);
    // The read-only answer arrives with /me, after the page's own.
    await screen.findAllByTestId('read-only-reason');
    expect(await button('Subscribe to Professional')).toBeEnabled();
    expect(screen.queryByText(enBilling.subscribe.trialKept)).not.toBeInTheDocument();
  });

  it('ACTIVE without a card subscription: says when the paid time ends and offers nothing to buy', async () => {
    openPaddleBilling(ACTIVE, NO_CARD);
    expect(await screen.findByText(/Your paid time ends on/)).toHaveTextContent('Your paid time ends on 2026-12-30');
    expect(screen.queryByRole('button', { name: /^(Subscribe|Upgrade|Buy)/ })).not.toBeInTheDocument();
  });

  it('ALREADY_SUBSCRIBED and an unreachable Paddle each read their own copy', async () => {
    const answers = [reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { reason: 'ALREADY_SUBSCRIBED' } }), reply(503, { code: 'PAYMENT_PROVIDER_UNAVAILABLE' })];
    openPaddleBilling(TRIAL, NO_CARD, { handlers: { '/billing/paddle/checkout': () => answers.shift()! } });
    const u = userEvent.setup();
    await u.click(await button('Subscribe to Basic'));
    expect(await screen.findByText(enBilling.unavailable.ALREADY_SUBSCRIBED)).toBeInTheDocument();
    await u.click(await button('Subscribe to Basic'));
    expect(await screen.findByText(enBilling.failure.paddle)).toBeInTheDocument();
  });
});

describe('the card', () => {
  it('shows the next payment and Update card, which opens the card page', async () => {
    const assign = stubAssign();
    openPaddleBilling(ACTIVE, WITH_CARD, { handlers: { '/billing/paddle/card': URL_REPLY } });
    expect(await screen.findByTestId('billing-next-payment')).toHaveTextContent('2026-12-30');
    await userEvent.setup().click(await button('Update card'));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example/pay?_ptxn=txn_1'));
  });

  it.each([
    ['past_due while still ACTIVE', ACTIVE, 'past_due' as const],
    ['GRACE', pro(GRACE_3), 'active' as const],
    ['READ_ONLY and past_due', pro(READ_ONLY), 'past_due' as const],
  ])('%s: says the payment failed and offers to update the card and pay', async (_name, state, status) => {
    const mock = openPaddleBilling(state, { subscription: card({ status }), payments: [] }, { handlers: { '/billing/paddle/card': URL_REPLY } });
    stubAssign();
    const pay = await button('Update card and pay');
    expect(pay.closest('[role="alert"]')).toHaveTextContent('Your last payment failed');
    expect(screen.queryByRole('button', { name: 'Update card' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Subscribe/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('billing-next-payment')).not.toBeInTheDocument();
    await userEvent.setup().click(pay);
    await waitFor(() => expect(postsTo(mock, '/billing/paddle/card')).toHaveLength(1));
  });

  it('a scheduled cancel: no next payment, and Undo is offered', async () => {
    openPaddleBilling(ACTIVE, { subscription: card({ cancelsAt: '2026-12-30T00:00:00.000Z' }), payments: [] }, { over: { cancelsAt: '2026-12-30T00:00:00.000Z' } });
    expect(await button('Undo cancellation')).toBeEnabled();
    expect(screen.queryByTestId('billing-next-payment')).not.toBeInTheDocument();
  });

  it('a subscription Paddle has ended: the end date and when to subscribe again, and no Undo', async () => {
    openPaddleBilling(ACTIVE, { ...NO_CARD, ended: true }, { over: { cancelsAt: '2026-12-30T00:00:00.000Z' } });
    expect(await screen.findByTestId('cancel-scheduled')).toHaveTextContent('Cancels on 2026-12-30');
    expect(screen.getByText(/Your paid time ends on/)).toHaveTextContent('You can subscribe here once it has ended');
    expect(screen.queryByRole('button', { name: 'Undo cancellation' })).not.toBeInTheDocument();
  });

  it('an undo refused SUBSCRIPTION_ENDED (it ended after the page loaded) reads its own copy', async () => {
    openPaddleBilling(ACTIVE, WITH_CARD, {
      over: { cancelsAt: '2026-12-30T00:00:00.000Z' },
      handlers: { '/billing/cancel/undo': reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { reason: 'SUBSCRIPTION_ENDED' } }) },
    });
    await userEvent.setup().click(await button('Undo cancellation'));
    expect(await screen.findByText(enBilling.unavailable.SUBSCRIPTION_ENDED)).toBeInTheDocument();
  });

  it('a scheduled cancel offers nothing to buy or lower, and says why', async () => {
    openPaddleBilling(ACTIVE, { subscription: card({ nextBilledAt: null }), payments: [] }, { over: { cancelsAt: '2026-12-30T00:00:00.000Z', extraProjects: 2 } });
    expect(await screen.findByText(enBilling.change.cancelling)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Upgrade|Downgrade|Buy|Lower)/ })).not.toBeInTheDocument();
  });

  it('cancelling takes away the notice of an earlier change', async () => {
    const cancelled = summaryOf(ACTIVE, WITH_CARD, { cancelsAt: '2026-12-30T00:00:00.000Z' });
    openPaddleBilling(ACTIVE, WITH_CARD, { handlers: { '/billing/plan': reply(200, summaryOf(ACTIVE, WITH_CARD)), '/billing/cancel': reply(200, cancelled) } });
    const u = userEvent.setup();
    await u.click(await button('Downgrade to Basic'));
    await u.click(await button('Confirm downgrade'));
    expect(await screen.findByText(enBilling.change.doneDowngrade)).toBeInTheDocument();
    await u.type(screen.getByLabelText(/Type .* to confirm/), 'Nairobi Contractors Ltd');
    await u.click(screen.getByRole('button', { name: 'Cancel subscription' }));
    expect(await button('Undo cancellation')).toBeEnabled();
    expect(screen.queryByText(enBilling.change.doneDowngrade)).not.toBeInTheDocument();
  });

  it('a cancel Paddle could not be told about says it was NOT cancelled', async () => {
    openPaddleBilling(ACTIVE, WITH_CARD, { handlers: { '/billing/cancel': reply(503, { code: 'PAYMENT_PROVIDER_UNAVAILABLE' }) } });
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText(/Type .* to confirm/), 'Nairobi Contractors Ltd');
    await u.click(screen.getByRole('button', { name: 'Cancel subscription' }));
    expect(await screen.findByText(enBilling.failure.cancel)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel subscription' })).toBeEnabled();
  });
});

describe('payments', () => {
  const open = (payments: ReturnType<typeof payment>[], more = {}) => openPaddleBilling(ACTIVE, { subscription: card(), payments }, more);
  const rows = async () => within(await screen.findByRole('table', { name: 'Payments' })).getAllByRole('row').slice(1);

  it('lists what each was for, the total and its refund or dispute', async () => {
    const adjusted = (action: string, status: string, totalMinor = 1005) => [{ action, status, totalMinor }];
    open([
      payment({ id: 'a', origin: 'api' }),
      payment({ id: 'b', origin: 'subscription_recurring', adjustments: adjusted('refund', 'approved') }),
      payment({ id: 'c', origin: 'subscription_update', adjustments: adjusted('refund', 'pending_approval') }),
      payment({ id: 'd', origin: 'web', currency: 'EUR', totalMinor: 123456789, adjustments: adjusted('chargeback', 'approved') }),
      payment({ id: 'f', origin: 'subscription_charge' }),
      payment({ id: 'e', adjustments: adjusted('chargeback_warning', 'pending_approval') }),
    ]);
    const cells = (await rows()).map((row) => within(row).getAllByRole('cell').slice(0, 2).map((c) => c.textContent));
    expect(cells).toEqual([
      ['Subscription', '$162.40'],
      ['RenewalRefunded: $10.05', '$162.40'],
      ['Plan change or add-onRefund being reviewed: $10.05', '$162.40'],
      ['PaymentDisputed with the bank: 10.05 EUR', '1,234,567.89 EUR'],
      ['Plan change or add-on', '$162.40'],
      ['Subscription', '$162.40'],
    ]);
  });

  it('Invoice asks for a fresh link and opens it in the same tab', async () => {
    const assign = stubAssign();
    open([payment()], { handlers: { [`/billing/paddle/payments/${PAYMENT}/invoice`]: reply(200, { url: 'https://files.example/inv.pdf' }) } });
    await userEvent.setup().click(await button('Open invoice 123-10001'));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://files.example/inv.pdf'));
  });

  it('a payment with no number names its date', async () => {
    open([payment({ invoiceNumber: null })]);
    expect(await button('Open the invoice of 2026-12-01')).toBeEnabled();
  });

  it('old invoices are hidden when there are none, and cannot be paid when there are', async () => {
    const invoice = { id: 'i', number: 7, displayNumber: 'INV-000007', kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 12000, effect: {}, description: 'Professional', createdAt: '2026-11-01T08:00:00.000Z', paidAt: null, voidedAt: null };
    open([], { invoices: [invoice] });
    expect(await screen.findByRole('table', { name: 'Earlier invoices' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download INV-000007 as PDF' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Pay INV-000007' })).not.toBeInTheDocument();
  });

  it('with neither: says no payments yet, and shows no invoices', async () => {
    open([]);
    expect(await screen.findByText('No payments yet.')).toBeInTheDocument();
    expect(screen.queryByText('Earlier invoices')).not.toBeInTheDocument();
  });

  it('Arabic: Western digits, the currency word isolated with its number', async () => {
    await setLocale('ar');
    open([payment()]);
    const table = await screen.findByRole('table', { name: arBilling.payments.title });
    const amount = within(table).getByText('162.40 دولارًا');
    expect(amount.tagName).toBe('BDI');
    expect(document.body.textContent).not.toMatch(/[\u0660-\u0669]|شلن/);
  });
});
