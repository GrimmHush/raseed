import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import arBilling from '../../locales/ar/billing.json';
import enBilling from '../../locales/en/billing.json';
import { bodyOf, reply } from '../../test/stubApi';
import { ACTIVE, PAYMENT, TRIAL, card, openPaddleBilling, payment, postsTo, previews, stubAssign, summaryOf } from '../../test/paddleBillingFixtures';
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
    await u.click(screen.getByRole('radio', { name: 'Annual' }));
    await u.click(subscribe);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example/pay?_ptxn=txn_1'));
    expect(bodyOf(postsTo(mock, '/billing/paddle/checkout')[0])).toEqual({ planId: 'BASIC', interval: 'ANNUAL' });
  });

  it('prices are in USD only; an annual choice shows add-ons for 12 months', async () => {
    openPaddleBilling(TRIAL, NO_CARD);
    const basic = await screen.findByTestId('plan-BASIC');
    const facts = () => [...basic.querySelectorAll('dd')].map((d) => d.textContent);
    expect(basic).toHaveTextContent('$75 per month');
    expect(facts()).toEqual(['2', '3', '$15 per month', '$40 per month']);
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Annual' }));
    expect(basic).toHaveTextContent('$750 per year');
    expect(basic).toHaveTextContent('Saves $150 a year');
    expect(facts()).toEqual(['2', '3', '$180 per year', '$480 per year']);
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

  it('ACTIVE without a card subscription: shows the plans and add-ons turned off, and says from when (D-223)', async () => {
    openPaddleBilling(ACTIVE, NO_CARD);
    expect(await screen.findByText(/Your paid time ends on/)).toHaveTextContent('Your paid time ends on 2026-12-30');
    expect(screen.getByTestId('purchase-hold')).toHaveTextContent('After 2026-12-30 you can subscribe here');
    expect(await button('Add projects')).toBeDisabled();
    expect(await button('Add seats to Westlands Tower')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Subscribe/ })).not.toBeInTheDocument();
    await userEvent.setup().click(await button('Change plan'));
    expect(await button('Upgrade to Enterprise')).toBeDisabled();
    expect(await button('Downgrade to Basic')).toBeDisabled();
    expect(screen.getByTestId('plan-ENTERPRISE')).toHaveTextContent('$230 per month');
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

  it('while a payment is failing nothing can be changed, a smaller plan included (D-223)', async () => {
    openPaddleBilling(ACTIVE, { subscription: card({ status: 'past_due' }), payments: [] });
    expect(await screen.findByTestId('purchase-hold')).toHaveTextContent(enBilling.hold.overdue);
    await userEvent.setup().click(await button('Change plan'));
    for (const name of ['Downgrade to Basic', 'Upgrade to Enterprise', 'Add projects', 'Add seats to Westlands Tower']) expect(await button(name)).toBeDisabled();
  });

  it('read-only with a card that is not failing: does not point at plans that are not on the page', async () => {
    openPaddleBilling(pro(READ_ONLY), WITH_CARD);
    expect(await screen.findByTestId('purchase-hold')).toHaveTextContent(enBilling.hold.inactive);
  });

  it('a scheduled cancel: no next payment, and Undo is offered', async () => {
    openPaddleBilling(ACTIVE, { subscription: card({ cancelsAt: '2026-12-30T00:00:00.000Z' }), payments: [] }, { over: { cancelsAt: '2026-12-30T00:00:00.000Z' } });
    expect(await button('Undo cancellation')).toBeEnabled();
    expect(screen.queryByTestId('billing-next-payment')).not.toBeInTheDocument();
  });

  it('a subscription Paddle has ended: the end date and when to subscribe again, and no Undo', async () => {
    openPaddleBilling(ACTIVE, { ...NO_CARD, ended: true }, { over: { cancelsAt: '2026-12-30T00:00:00.000Z' } });
    expect(await screen.findByText(/Your paid time ends on/)).toHaveTextContent('You can subscribe here once it has ended');
    expect(screen.queryByTestId('cancel-scheduled')).not.toBeInTheDocument();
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

  it('a scheduled cancel turns off buying, offers nothing to lower, and says why', async () => {
    openPaddleBilling(ACTIVE, { subscription: card({ nextBilledAt: null }), payments: [] }, { over: { cancelsAt: '2026-12-30T00:00:00.000Z', extraProjects: 2 } });
    expect(await screen.findByText(enBilling.change.cancelling)).toBeInTheDocument();
    for (const add of screen.getAllByRole('button', { name: /^Add/ })) expect(add).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Fewer/ })).not.toBeInTheDocument();
  });

  it('cancelling takes away the notice of an earlier change', async () => {
    const cancelled = summaryOf(ACTIVE, WITH_CARD, { cancelsAt: '2026-12-30T00:00:00.000Z' });
    openPaddleBilling(ACTIVE, WITH_CARD, { handlers: { '/billing/paddle/change/preview': previews, '/billing/paddle/change': reply(200, { changed: true }), '/billing/cancel': reply(200, cancelled) } });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Downgrade to Basic'));
    await u.click(await button('Confirm change'));
    expect(await screen.findByText(enBilling.change.doneAtRenewal)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Cancel subscription' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel subscription' }));
    expect(await button('Undo cancellation')).toBeEnabled();
    expect(screen.queryByText(enBilling.change.doneAtRenewal)).not.toBeInTheDocument();
  });

  it('a cancel Paddle could not be told about says it was NOT cancelled', async () => {
    openPaddleBilling(ACTIVE, WITH_CARD, { handlers: { '/billing/cancel': reply(503, { code: 'PAYMENT_PROVIDER_UNAVAILABLE' }) } });
    const u = userEvent.setup();
    await u.click(await button('Cancel subscription'));
    const dialog = within(screen.getByRole('dialog'));
    await u.click(dialog.getByRole('button', { name: 'Cancel subscription' }));
    expect(await dialog.findByText(enBilling.failure.cancel)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Cancel subscription' })).toBeEnabled();
  });
});

describe('the subscription at the top (D-220)', () => {
  it('one price for the plan and its extras, with the parts, and when the card is charged', async () => {
    const withSeats = summaryOf(ACTIVE, WITH_CARD, { extraProjects: 2 });
    const summary = { ...withSeats, usage: { ...withSeats.usage, seats: withSeats.usage.seats.map((s) => ({ ...s, extraSeats: 1, total: 4 })) } };
    openPaddleBilling(ACTIVE, WITH_CARD, { handlers: { '/billing/summary': reply(200, summary) } });
    const price = await screen.findByTestId('billing-price');
    expect(price).toHaveTextContent('$235 per month, before tax');
    expect([...price.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Professional: $140', 'Extra seats: 1 × $15', 'Extra projects: 2 × $40']);
    expect(screen.getByTestId('billing-next-payment')).toHaveTextContent('Renews automatically on 2026-12-30. Your card is charged then.');
  });

  it('names the card that is charged, and one whose brand Paddle does not know', async () => {
    openPaddleBilling(ACTIVE, { ...WITH_CARD, card: { type: 'american_express', last4: '0005' } });
    expect(await screen.findByTestId('billing-card')).toHaveTextContent('American Express card ending in 0005');
    cleanup();
    openPaddleBilling(ACTIVE, { ...WITH_CARD, card: { type: 'unknown', last4: '4242' } });
    expect(await screen.findByTestId('billing-card')).toHaveTextContent(/^Card ending in 4242$/);
  });

  it('a yearly price counts 12 months of an extra', async () => {
    openPaddleBilling({ ...ACTIVE, interval: 'ANNUAL' }, WITH_CARD, { over: { extraProjects: 1 } });
    expect(await screen.findByTestId('billing-price')).toHaveTextContent('$1,880 per year, before tax');
  });

  it('a trial has no price and nothing to cancel, and no empty payments', async () => {
    openPaddleBilling(TRIAL, NO_CARD);
    expect(await screen.findByTestId('billing-period-end')).toHaveTextContent('Your free trial ends on 2026-12-13.');
    expect(screen.queryByTestId('billing-price')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel subscription' })).not.toBeInTheDocument();
    expect(screen.queryByText('No payments yet.')).not.toBeInTheDocument();
  });

  it('paid time that ran out with no card says so, not that a payment failed', async () => {
    openPaddleBilling(pro(GRACE_3), NO_CARD);
    expect(await screen.findByTestId('billing-period-end')).toHaveTextContent(/^Your paid time has ended\. .* unless you subscribe\.$/);
    expect(await button('Subscribe to Professional')).toBeEnabled();
  });

  it('an older error does not come back when a downgrade is dismissed', async () => {
    openPaddleBilling(ACTIVE, { subscription: card(), payments: [payment()] }, { handlers: { '/billing/paddle/change/preview': previews, [`/billing/paddle/payments/${PAYMENT}/invoice`]: reply(503, { code: 'PAYMENT_PROVIDER_UNAVAILABLE' }) } });
    const u = userEvent.setup();
    await u.click(await button('Open invoice 123-10001'));
    expect(await screen.findByText(enBilling.failure.paddle)).toBeInTheDocument();
    await u.click(await button('Change plan'));
    await u.click(await button('Downgrade to Basic'));
    await u.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(enBilling.failure.paddle)).not.toBeInTheDocument();
  });

  it('a card that can still be charged can be cancelled after the app became read-only', async () => {
    openPaddleBilling(pro(READ_ONLY), { subscription: card({ status: 'past_due' }), payments: [] });
    expect(await button('Cancel subscription')).toBeEnabled();
  });

  it('a cancel made at Paddle says when it ends, and offers no Undo it could not do', async () => {
    openPaddleBilling(ACTIVE, { subscription: card({ nextBilledAt: null, cancelsAt: '2026-12-30T00:00:00.000Z' }), payments: [] });
    expect(await screen.findByTestId('cancel-scheduled')).toHaveTextContent('ends on 2026-12-30');
    expect(screen.queryByRole('button', { name: /Undo|Cancel subscription/ })).not.toBeInTheDocument();
  });
});

describe('payments', () => {
  const open = (payments: ReturnType<typeof payment>[], more = {}) => openPaddleBilling(ACTIVE, { subscription: card(), payments }, more);
  const rows = async () => within(await screen.findByRole('list', { name: 'Payments' })).getAllByRole('listitem');
  /** What it was for with any badges, and the amount; the date between them is the same in all. */
  const said = (row: HTMLElement) => [row.firstElementChild!.textContent!.replace(/\d{4}-\d{2}-\d{2}/, ''), within(row).getByTestId('payment-amount').textContent];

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
    const cells = (await rows()).map(said);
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

  it('an invoice from before is a row of the same history, and cannot be paid', async () => {
    const invoice = { id: 'i', number: 7, displayNumber: 'INV-000007', kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 12000, effect: {}, description: 'Professional', createdAt: '2026-11-01T08:00:00.000Z', paidAt: null, voidedAt: null };
    open([], { invoices: [invoice] });
    const row = (await rows())[0]!;
    expect(said(row)).toEqual(['ProfessionalOpen', 'KES 12,000']);
    expect(screen.getByRole('button', { name: 'Download INV-000007 as PDF' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Pay INV-000007' })).not.toBeInTheDocument();
  });

  it('with neither: says no payments yet', async () => {
    open([]);
    expect(await screen.findByText('No payments yet.')).toBeInTheDocument();
  });

  it('Arabic: Western digits, the currency word isolated with its number', async () => {
    await setLocale('ar');
    open([payment()]);
    const list = await screen.findByRole('list', { name: arBilling.payments.title });
    const amount = within(list).getByText('162.40 دولارًا');
    expect(amount.tagName).toBe('BDI');
    expect(document.body.textContent).not.toMatch(/[\u0660-\u0669]|شلن/);
  });
});
