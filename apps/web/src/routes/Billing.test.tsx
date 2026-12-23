import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CANCEL_REASONS, exportAllowed, type SubscriptionStatusValue } from '@raseed/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, deferred, fileReply, reply, spyOnSave, stubApi } from '../test/stubApi';
import { CANCELLED, READ_ONLY, sub, meReply, sessionAs } from '../test/subscriptionFixtures';
import { AppRoutes } from '../App';
import { Billing } from './Billing';
import arBilling from '../locales/ar/billing.json';
import enBilling from '../locales/en/billing.json';

// M18 T3 (audit-carry B3): the real shared `exportAllowed`, spied on, so a test can show the export card calls it.
const sharedExport = vi.hoisted(() => ({ actual: null as null | ((status: SubscriptionStatusValue) => boolean) }));
vi.mock('@raseed/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@raseed/shared')>();
  sharedExport.actual = actual.exportAllowed;
  return { ...actual, exportAllowed: vi.fn(actual.exportAllowed) };
});

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const INV = '33333333-3333-4333-8333-333333333333';
// O3 (VAT) and O1 (refund rule): the exact copy.
const VAT_NOTE = 'Prices exclude VAT and other sales taxes. Tax is added at checkout where it applies.';
const REFUND_RULE = 'Payments are not refunded for unused time, except in a dispute (you forgot to cancel before a renewal, chose the wrong plan, or the app did not work as promised) or when you reject a change to our terms on an annual plan. The setup fee is not refundable once setup is done.';

const plans = {
  plans: [
    { id: 'BASIC', monthlyPriceKes: 5000, annualPriceKes: 50000, maxProjects: 2, seatsPerProject: 3, extraSeatPriceKes: 500, extraProjectPriceKes: 5000, monthlyPriceUsd: 75, annualPriceUsd: 750, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
    { id: 'PROFESSIONAL', monthlyPriceKes: 12000, annualPriceKes: 120000, maxProjects: 10, seatsPerProject: 5, extraSeatPriceKes: 400, extraProjectPriceKes: 5000, monthlyPriceUsd: 140, annualPriceUsd: 1400, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
    { id: 'ENTERPRISE', monthlyPriceKes: 30000, annualPriceKes: 300000, maxProjects: 5, seatsPerProject: 10, extraSeatPriceKes: 300, extraProjectPriceKes: 5000, monthlyPriceUsd: 230, annualPriceUsd: 2300, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
  ],
};
const planRow = (id: string) => plans.plans.find((p) => p.id === id)!;

/** The shared fixtures use a plan id the price list does not have; the billing screen needs a real one. */
const real = (s: Record<string, unknown>) => ({ ...s, planId: plans.plans.some((p) => p.id === s.planId) ? s.planId : 'PROFESSIONAL' });

const summaryOf = (raw: Record<string, unknown>, over: Record<string, unknown> = {}) => {
  const subscription = real(raw);
  return {
  subscription: { ...subscription, cancelledAt: null, cancelsAt: null, exportRequestedAt: null, exportUsed: false, extraProjects: 0, ...over },
  plan: planRow(String(subscription.planId)),
  usage: {
    projects: { used: 2, max: 10 },
    seats: [
      { projectId: P1, name: 'Westlands Tower', used: 3, total: 5, extraSeats: 0 },
      { projectId: P2, name: 'Karen Villas', used: 5, total: 7, extraSeats: 2 },
    ],
  },
  openInvoices: [],
  paddle: null,
  };
};

const invoice = (over: Record<string, unknown> = {}) => ({
  id: INV, number: 7, displayNumber: 'INV-000007', kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 12000,
  effect: { planId: 'PROFESSIONAL', interval: 'MONTHLY' }, description: 'Professional, monthly',
  createdAt: '2026-12-01T08:00:00.000Z', paidAt: null, voidedAt: null, ...over,
});

const PRO_ACTIVE = sub({ planId: 'PROFESSIONAL' });
const PRO_TRIAL = sub({ planId: 'PROFESSIONAL', status: 'TRIALING', daysLeft: 9, trialEndsAt: '2026-12-13T00:00:00.000Z', periodEndsAt: null });

function open(
  subscription: Record<string, unknown>,
  handlers: Parameters<typeof stubApi>[0] = {},
  summaryOver: Record<string, unknown> = {},
  invoices: unknown[] = [],
  role = 'MANAGEMENT',
  entry = '/settings/billing',
) {
  const mock = stubApi({
    '/auth/refresh': sessionAs(role),
    '/me': meReply(real(subscription)),
    '/billing/plans': reply(200, plans),
    '/billing/summary': reply(200, summaryOf(subscription, summaryOver)),
    // M15 Task 13 (D-129): the screen asks for a page.
    '/billing/invoices': reply(200, { invoices, nextCursor: null }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <SubscriptionProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/settings/billing" element={<Billing />} />
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </SubscriptionProvider>
    </AuthProvider>,
  );
  return mock;
}
const plansTable = () => within(screen.getByRole('table', { name: 'Plans' }));
const rowOf = (name: RegExp) => plansTable().getByRole('row', { name });
const posts = (mock: ReturnType<typeof stubApi>, path: string) => callsTo(mock, path).filter(([, init]) => init?.method === 'POST');

describe('Billing', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('has one page heading', async () => {
    open(PRO_ACTIVE);
    await screen.findByText('20 days left');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('Load more fetches the next page of invoices (M15 Task 13, C12, D-129)', async () => {
    const mock = open(PRO_ACTIVE, {
      '/billing/invoices?limit=50': reply(200, { invoices: [invoice({ id: 'i2', number: 8, displayNumber: 'INV-000008', status: 'PAID' })], nextCursor: 'c2' }),
      '/billing/invoices?limit=50&cursor=c2': reply(200, { invoices: [invoice({ status: 'PAID' })], nextCursor: null }),
    });
    const table = await screen.findByRole('table', { name: 'Invoices' });
    expect(within(table).getAllByRole('rowheader').map((c) => c.textContent)).toEqual(['INV-000008']);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(within(table).getAllByRole('rowheader').map((c) => c.textContent)).toEqual(['INV-000008', 'INV-000007']));
    expect(callsTo(mock, '/billing/invoices?limit=50&cursor=c2')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('shows the status, days left, plan, period end and usage', async () => {
    open(PRO_ACTIVE);
    expect(await screen.findByRole('heading', { name: 'Billing' })).toBeInTheDocument();
    expect(await screen.findByText('20 days left')).toBeInTheDocument();
    expect(screen.getByTestId('billing-status')).toHaveTextContent('Active');
    expect(screen.getByTestId('billing-plan')).toHaveTextContent('Professional');
    expect(screen.getByTestId('billing-plan')).toHaveTextContent('Monthly');
    expect(screen.getByTestId('billing-period-end')).toHaveTextContent('2026-12-30');
    expect(screen.getByTestId('billing-projects')).toHaveTextContent('2 of 10');
    expect(screen.getByText('5 of 7 seats used', { exact: false }).closest('li')).toHaveTextContent('Karen Villas');
  });

  it('a trial switches plan with POST /billing/plan', async () => {
    const mock = open(PRO_TRIAL, { '/billing/plan': reply(200, summaryOf({ ...PRO_TRIAL, planId: 'BASIC' })) });
    const u = userEvent.setup();
    await u.click(within((await screen.findByRole('table', { name: 'Plans' }), rowOf(/Basic/))).getByRole('button', { name: 'Choose' }));
    await waitFor(() => expect(posts(mock, '/billing/plan')).toHaveLength(1));
    expect(bodyOf(posts(mock, '/billing/plan')[0])).toEqual({ planId: 'BASIC' });
    expect(within(rowOf(/Basic/)).queryByRole('button', { name: 'Choose' })).not.toBeInTheDocument();
    expect(within(rowOf(/Basic/)).getByText('Current plan')).toBeInTheDocument();
  });

  it('an upgrade shows the prorated quote first and posts only when confirmed', async () => {
    const mock = open(PRO_ACTIVE, {
      '/billing/quote?kind=UPGRADE&planId=ENTERPRISE': reply(200, {
        kind: 'UPGRADE', amountKes: 6500, planId: 'ENTERPRISE', interval: 'MONTHLY', periodStartsAt: null, periodEndsAt: '2026-12-30T00:00:00.000Z',
      }),
      '/billing/upgrade': reply(200, invoice({ kind: 'UPGRADE', amountKes: 6500, effect: { planId: 'ENTERPRISE' } })),
    });
    const u = userEvent.setup();
    await u.click(within((await screen.findByRole('table', { name: 'Plans' }), rowOf(/Enterprise/))).getByRole('button', { name: 'Upgrade' }));
    expect(await screen.findByText(/KES 6,500/)).toBeInTheDocument();
    // O3, O1: the quote panel states the VAT position and the refund rule before the user confirms.
    // The plan prices carry the VAT line too, so it appears twice; the refund rule only in the quote.
    expect(screen.getAllByText(VAT_NOTE)).toHaveLength(2);
    expect(screen.getByText(REFUND_RULE)).toBeInTheDocument();
    expect(posts(mock, '/billing/upgrade')).toHaveLength(0);
    await u.click(screen.getByRole('button', { name: 'Confirm and create invoice' }));
    await waitFor(() => expect(posts(mock, '/billing/upgrade')).toHaveLength(1));
    expect(bodyOf(posts(mock, '/billing/upgrade')[0])).toEqual({ planId: 'ENTERPRISE' });
    // The invoice that was created is offered for payment.
    expect(await screen.findByRole('region', { name: 'Pay invoice INV-000007' })).toBeInTheDocument();
  });

  it('a blocked downgrade lists the projects to archive and the seats to free', async () => {
    open(PRO_ACTIVE, {
      '/billing/plan': reply(409, {
        code: 'PLAN_DOWNGRADE_BLOCKED',
        details: {
          activeProjects: 5, maxProjects: 2, projects: [{ id: P1, name: 'Westlands Tower' }, { id: P2, name: 'Karen Villas' }],
          seatOverflows: [{ projectId: P2, used: 5, total: 3 }],
        },
      }),
    });
    const u = userEvent.setup();
    await u.click(within((await screen.findByRole('table', { name: 'Plans' }), rowOf(/Basic/))).getByRole('button', { name: 'Downgrade' }));
    const blocked = await screen.findByTestId('downgrade-blocked');
    expect(blocked).toHaveTextContent('Your company does not fit the smaller plan yet');
    const list = within(blocked).getByRole('list', { name: 'Projects to archive first' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Westlands Tower', 'Karen Villas']);
    expect(blocked).toHaveTextContent('Karen Villas: 5 seats used, 3 allowed');
    // Final review M9: the project name is isolated, so a Latin name cannot reorder an Arabic sentence.
    const seats = within(blocked).getByRole('list', { name: 'Seats to free first' });
    expect(seats.querySelector('bdi')).toHaveTextContent(/^Karen Villas$/);
  });

  it('M-Pesa: sends the request, polls every 3 s and refreshes /me when PAID', async () => {
    let polls = 0;
    const mock = open(PRO_ACTIVE, {
      [`/billing/invoices/${INV}/pay`]: reply(200, { kind: 'STK_SENT' }),
      [`/billing/invoices/${INV}`]: () => reply(200, invoice({ status: ++polls >= 2 ? 'PAID' : 'OPEN' })),
    }, {}, [invoice()]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    await u.click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    await u.type(screen.getByLabelText('M-Pesa phone number'), '0712345678');
    await u.click(screen.getByRole('button', { name: 'Send payment request' }));
    expect(bodyOf(posts(mock, `/billing/invoices/${INV}/pay`)[0])).toEqual({ method: 'MPESA', phone: '0712345678' });
    expect(await screen.findByText(/Waiting for the M-Pesa prompt/)).toBeInTheDocument();
    const meBefore = callsTo(mock, '/me').length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(polls).toBe(1);
    expect(screen.queryByText('Payment received. Thank you.')).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(polls).toBe(2);
    expect(await screen.findByText('Payment received. Thank you.')).toBeInTheDocument();
    expect(callsTo(mock, '/me').length).toBeGreaterThan(meBefore);
  });

  it('M-Pesa: gives up after 3 minutes (the server hold) with a timeout message', async () => {
    let polls = 0;
    open(PRO_ACTIVE, {
      [`/billing/invoices/${INV}/pay`]: reply(200, { kind: 'STK_SENT' }),
      [`/billing/invoices/${INV}`]: () => { polls += 1; return reply(200, invoice()); },
    }, {}, [invoice()]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    await u.click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    await u.type(screen.getByLabelText('M-Pesa phone number'), '0712345678');
    await u.click(screen.getByRole('button', { name: 'Send payment request' }));
    await screen.findByText(/Waiting for the M-Pesa prompt/);
    await act(async () => { await vi.advanceTimersByTimeAsync(177_000); });
    expect(screen.queryByText(/did not receive the payment confirmation/)).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByText(/did not receive the payment confirmation/)).toBeInTheDocument();
    expect(polls).toBe(60);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(polls).toBe(60);
  });

  it('O3, O1: the plan prices state the VAT position; the pay panel states the refund rule above Pay', async () => {
    open(PRO_ACTIVE, {}, {}, [invoice()]);
    await screen.findByRole('table', { name: 'Plans' });
    expect(screen.getAllByText(VAT_NOTE)).toHaveLength(1);
    expect(screen.queryByText(REFUND_RULE)).not.toBeInTheDocument();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    const rule = screen.getByText(REFUND_RULE);
    const send = screen.getByRole('button', { name: 'Send payment request' });
    expect(rule.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('O3, O1 (Arabic): the same two lines', async () => {
    await setLocale('ar');
    open(PRO_ACTIVE, {}, {}, [invoice()]);
    await screen.findByRole('table', { name: 'الباقات' });
    expect(screen.getByText('الأسعار لا تشمل ضريبة القيمة المضافة ولا ضرائب المبيعات الأخرى. تُضاف الضريبة عند الدفع حيثما تنطبق.')).toBeInTheDocument();
    // M18 (carry T-ar): the pay panel's refund rule is the Arabic copy, compared with the locale file's own value (not a
    // literal), so the owner's edit of the Arabic text does not churn this test.
    expect(screen.queryByText(arBilling.refundRule)).not.toBeInTheDocument();
    await userEvent.setup().click(await screen.findByRole('button', { name: arBilling.invoices.payLabel.replace('{{number}}', 'INV-000007') }));
    expect(screen.getByText(arBilling.refundRule)).toBeInTheDocument();
    expect(screen.queryByText(REFUND_RULE)).not.toBeInTheDocument();
  });

  it('hides M-Pesa when paymentMethods lacks it (M15, C18): card is the only choice and is chosen', async () => {
    const mock = open(PRO_ACTIVE, {
      '/billing/summary': reply(200, { ...summaryOf(PRO_ACTIVE), paymentMethods: ['CARD'] }),
      [`/billing/invoices/${INV}/pay`]: reply(200, { kind: 'REDIRECT', url: 'https://checkout.example/x' }),
    }, {}, [invoice()]);
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    expect(screen.queryByRole('radio', { name: 'M-Pesa' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('M-Pesa phone number')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Card' })).toBeChecked();
    await u.click(screen.getByRole('button', { name: 'Continue to card payment' }));
    expect(bodyOf(posts(mock, `/billing/invoices/${INV}/pay`)[0])).toEqual({ method: 'CARD' });
  });

  it('offers M-Pesa first when paymentMethods has it', async () => {
    open(PRO_ACTIVE, { '/billing/summary': reply(200, { ...summaryOf(PRO_ACTIVE), paymentMethods: ['MPESA', 'CARD'] }) }, {}, [invoice()]);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    expect(screen.getByRole('radio', { name: 'M-Pesa' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Card' })).not.toBeChecked();
  });

  it.each([
    ['en', 'Pay INV-000007', 'M-Pesa phone number', 'Send payment request', 'The M-Pesa payment did not go through. The provider said: Wrong PIN entered'],
    ['ar', 'دفع INV-000007', 'رقم هاتف إم-بيسا', 'إرسال طلب الدفع', 'لم تتم عملية الدفع عبر إم-بيسا. رسالة مزوّد الدفع: Wrong PIN entered'],
  ])('stops polling and shows the failure reason (%s; M15, C21)', async (locale, payName, phoneLabel, sendName, message) => {
    await setLocale(locale as 'en' | 'ar');
    let polls = 0;
    let checks = 0;
    open(PRO_ACTIVE, {
      [`/billing/invoices/${INV}/pay`]: reply(200, { kind: 'STK_SENT' }),
      [`/billing/invoices/${INV}/attempt`]: () => { checks += 1; return reply(200, { status: 'FAILED', reason: 'Wrong PIN entered' }); },
      [`/billing/invoices/${INV}`]: () => { polls += 1; return reply(200, invoice()); },
    }, {}, [invoice()]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    await u.click(await screen.findByRole('button', { name: payName }));
    await u.type(screen.getByLabelText(phoneLabel), '0712345678');
    await u.click(screen.getByRole('button', { name: sendName }));
    // Ticks 1-4 read the invoice only; tick 5 (15 s) also asks how the attempt stands.
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect([polls, checks]).toEqual([4, 0]);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(checks).toBe(1);
    // The provider's text is isolated (<bdi>), so Latin text cannot reorder the Arabic sentence around it.
    const reason = await screen.findByText('Wrong PIN entered', { selector: 'bdi' });
    expect(reason.closest('[role="alert"]')?.textContent).toBe(message);
    // Stopped: no more polls.
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect([polls, checks]).toEqual([5, 1]);
  });

  it('a failure with no reason says so plainly, and Try again goes back to the form', async () => {
    open(PRO_ACTIVE, {
      [`/billing/invoices/${INV}/pay`]: reply(200, { kind: 'STK_SENT' }),
      [`/billing/invoices/${INV}/attempt`]: reply(200, { status: 'FAILED', reason: null }),
      [`/billing/invoices/${INV}`]: reply(200, invoice()),
    }, {}, [invoice()]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const u = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    await u.click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    await u.type(screen.getByLabelText('M-Pesa phone number'), '0712345678');
    await u.click(screen.getByRole('button', { name: 'Send payment request' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(await screen.findByText('The M-Pesa payment did not go through.')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByRole('button', { name: 'Send payment request' })).toBeInTheDocument();
  });

  it('PAYMENT_IN_PROGRESS shows its message and stays on the form', async () => {
    open(PRO_ACTIVE, {
      [`/billing/invoices/${INV}/pay`]: reply(409, { code: 'PAYMENT_IN_PROGRESS', details: { retryAfterSeconds: 90 } }),
    }, {}, [invoice()]);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    await u.type(screen.getByLabelText('M-Pesa phone number'), '0712345678');
    await u.click(screen.getByRole('button', { name: 'Send payment request' }));
    expect(await screen.findByText(/A payment for your company was started a moment ago/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send payment request' })).toBeInTheDocument();
  });

  it('card: redirects to the provider url', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const mock = open(PRO_ACTIVE, {
      [`/billing/invoices/${INV}/pay`]: reply(200, { kind: 'REDIRECT', url: 'https://pay.example/checkout/abc' }),
    }, {}, [invoice()]);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    await u.click(screen.getByRole('radio', { name: 'Card' }));
    await u.click(screen.getByRole('button', { name: 'Continue to card payment' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.example/checkout/abc'));
    expect(bodyOf(posts(mock, `/billing/invoices/${INV}/pay`)[0])).toEqual({ method: 'CARD' });
  });

  it('BILLING_EMAIL_REQUIRED asks for an email and resends with it', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    let n = 0;
    const mock = open(PRO_ACTIVE, {
      [`/billing/invoices/${INV}/pay`]: () => (++n === 1
        ? reply(422, { code: 'BILLING_EMAIL_REQUIRED' })
        : reply(200, { kind: 'REDIRECT', url: 'https://pay.example/c' })),
    }, {}, [invoice()]);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Pay INV-000007' }));
    await u.click(screen.getByRole('radio', { name: 'Card' }));
    await u.click(screen.getByRole('button', { name: 'Continue to card payment' }));
    const email = await screen.findByLabelText('Email for the receipt');
    expect(screen.getByText('Enter an email address for the payment receipt.')).toBeInTheDocument();
    await u.type(email, 'boss@acme.co.ke');
    await u.click(screen.getByRole('button', { name: 'Continue to card payment' }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(bodyOf(posts(mock, `/billing/invoices/${INV}/pay`)[1])).toEqual({ method: 'CARD', email: 'boss@acme.co.ke' });
  });

  describe('cancellation at the end of the paid period (O1, M17-d, M17-e)', () => {
    const SCHEDULED = { cancelsAt: '2026-12-30T00:00:00.000Z', cancelledAt: '2026-12-02T08:00:00.000Z' };

    it('ACTIVE: the warning names the period end; cancelling needs the company name typed and shows the scheduled state', async () => {
      const mock = open(PRO_ACTIVE, { '/billing/cancel': reply(200, summaryOf(PRO_ACTIVE, SCHEDULED)) });
      const u = userEvent.setup();
      const button = await screen.findByRole('button', { name: 'Cancel subscription' });
      expect(
        screen.getByText(/Your plan ends on/).textContent,
      ).toBe('Your plan ends on 2026-12-30. You keep full access until then; after that the app becomes read-only. Unused time is not refunded, except in a dispute or, on an annual plan, if you reject a change to our terms. You can pay again at any time to reactivate.');
      expect(button).toBeDisabled();
      await u.type(screen.getByLabelText(/Type .*Nairobi Contractors Ltd.* to confirm/), 'Nairobi Contractors Ltd');
      expect(button).toBeEnabled();
      await u.click(button);
      await waitFor(() => expect(posts(mock, '/billing/cancel')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/billing/cancel')[0])).toEqual({ confirm: true });
      expect(await screen.findByTestId('cancel-scheduled')).toHaveTextContent('Cancels on 2026-12-30; full access until then');
      expect(screen.queryByRole('button', { name: 'Cancel subscription' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Undo cancellation' })).toBeEnabled();
    });

    it('M18 (O7, D-168): the chosen reason and the trimmed note go with the cancel; the note keeps its no-personal-details hint and 300 cap', async () => {
      const mock = open(PRO_ACTIVE, { '/billing/cancel': reply(200, summaryOf(PRO_ACTIVE, SCHEDULED)) });
      const u = userEvent.setup();
      const button = await screen.findByRole('button', { name: 'Cancel subscription' });
      const reasons = within(screen.getByRole('group', { name: 'Why are you cancelling? (optional)' })).getAllByRole('radio');
      // The six codes, then "Prefer not to say" (no code), which is where the group starts.
      expect(reasons.map((r) => (r as HTMLInputElement).value)).toEqual([...CANCEL_REASONS, '']);
      expect(screen.getByRole('radio', { name: 'Prefer not to say' })).toBeChecked();
      await u.click(screen.getByRole('radio', { name: 'Moving to another tool' }));
      const note = screen.getByLabelText('Anything else you want to tell us? (optional)');
      expect(note).toHaveAttribute('maxLength', '300');
      expect(note).toHaveAccessibleDescription(/Please do not include personal details/);
      await u.type(note, '  Our head office chose one tool.  ');
      await u.type(screen.getByLabelText(/Type .*Nairobi Contractors Ltd.* to confirm/), 'Nairobi Contractors Ltd');
      await u.click(button);
      await waitFor(() => expect(posts(mock, '/billing/cancel')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/billing/cancel')[0])).toEqual({ confirm: true, reason: 'SWITCHED_TOOL', note: 'Our head office chose one tool.' });
    });

    it('M18 (T4 review): a reason picked and then "Prefer not to say" sends no reason', async () => {
      const mock = open(PRO_ACTIVE, { '/billing/cancel': reply(200, summaryOf(PRO_ACTIVE, SCHEDULED)) });
      const u = userEvent.setup();
      const button = await screen.findByRole('button', { name: 'Cancel subscription' });
      await u.click(screen.getByRole('radio', { name: 'Too expensive' }));
      await u.click(screen.getByRole('radio', { name: 'Prefer not to say' }));
      expect(screen.getByRole('radio', { name: 'Too expensive' })).not.toBeChecked();
      await u.type(screen.getByLabelText(/Type .*Nairobi Contractors Ltd.* to confirm/), 'Nairobi Contractors Ltd');
      await u.click(button);
      await waitFor(() => expect(posts(mock, '/billing/cancel')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/billing/cancel')[0])).toEqual({ confirm: true });
    });

    it('M18: a blank note is not sent (the API refuses an empty one)', async () => {
      const mock = open(PRO_ACTIVE, { '/billing/cancel': reply(200, summaryOf(PRO_ACTIVE, SCHEDULED)) });
      const u = userEvent.setup();
      const button = await screen.findByRole('button', { name: 'Cancel subscription' });
      await u.type(screen.getByLabelText('Anything else you want to tell us? (optional)'), '   ');
      await u.type(screen.getByLabelText(/Type .*Nairobi Contractors Ltd.* to confirm/), 'Nairobi Contractors Ltd');
      await u.click(button);
      await waitFor(() => expect(posts(mock, '/billing/cancel')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/billing/cancel')[0])).toEqual({ confirm: true });
    });

    it('scheduled: Undo posts /billing/cancel/undo and the cancel card returns', async () => {
      const mock = open(PRO_ACTIVE, { '/billing/cancel/undo': reply(200, summaryOf(PRO_ACTIVE)) }, SCHEDULED);
      const u = userEvent.setup();
      expect(await screen.findByTestId('cancel-scheduled')).toHaveTextContent('Cancels on 2026-12-30');
      // Full access until then: still ACTIVE, no export offer.
      expect(screen.getByTestId('billing-status')).toHaveTextContent('Active');
      expect(screen.queryByRole('button', { name: 'Request data export' })).not.toBeInTheDocument();
      await u.click(screen.getByRole('button', { name: 'Undo cancellation' }));
      await waitFor(() => expect(posts(mock, '/billing/cancel/undo')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/billing/cancel/undo')[0])).toEqual({});
      expect(await screen.findByRole('button', { name: 'Cancel subscription' })).toBeInTheDocument();
      expect(screen.queryByTestId('cancel-scheduled')).not.toBeInTheDocument();
    });

    it('TRIALING: the warning says the cancel takes effect at once (no paid time left)', async () => {
      open(PRO_TRIAL);
      await screen.findByRole('button', { name: 'Cancel subscription' });
      expect(screen.getByText(/Cancelling takes effect at once/)).toBeInTheDocument();
      // Final review M7: the immediate cancel says, as the scheduled one does, that paying again reactivates.
      expect(screen.getByText(/Cancelling takes effect at once.*You can pay again at any time to reactivate\./)).toBeInTheDocument();
      expect(screen.queryByText(/Your plan ends on/)).not.toBeInTheDocument();
    });

    it('a refused undo (CANCEL_NOT_SCHEDULED) reads its own copy', async () => {
      open(PRO_ACTIVE, { '/billing/cancel/undo': reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { status: 'ACTIVE', reason: 'CANCEL_NOT_SCHEDULED' } }) }, SCHEDULED);
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Undo cancellation' }));
      expect(await screen.findByText('There is no scheduled cancellation to undo. Refresh the billing page.')).toBeInTheDocument();
    });

    it.each([
      ['en', 'Undo cancellation', enBilling.unavailable.REFUND_ENDED_ACCESS],
      ['ar', 'التراجع عن الإلغاء', arBilling.unavailable.REFUND_ENDED_ACCESS],
    ])('O4 (M18-i): an undo refused REFUND_ENDED_ACCESS reads its own copy (%s), and the button stays', async (locale, undo, copy) => {
      await setLocale(locale as 'en' | 'ar');
      open(PRO_ACTIVE, { '/billing/cancel/undo': reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { status: 'ACTIVE', reason: 'REFUND_ENDED_ACCESS' } }) }, SCHEDULED);
      await userEvent.setup().click(await screen.findByRole('button', { name: undo }));
      expect(await screen.findByText(copy)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: undo })).toBeInTheDocument();
    });

    it('M17-q: an upgrade quote refused CANCEL_SCHEDULED says to undo first', async () => {
      open(PRO_ACTIVE, {
        '/billing/quote?kind=UPGRADE&planId=ENTERPRISE': reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { status: 'ACTIVE', reason: 'CANCEL_SCHEDULED' } }),
      }, SCHEDULED);
      await userEvent.setup().click(within((await screen.findByRole('table', { name: 'Plans' }), rowOf(/Enterprise/))).getByRole('button', { name: 'Upgrade' }));
      expect(await screen.findByText('Your subscription is set to cancel. Undo the cancellation first, then try again.')).toBeInTheDocument();
    });

    it('M17-j: an upgrade quote refused RENEWAL_PENDING says to wait for the renewal', async () => {
      open(PRO_ACTIVE, {
        '/billing/quote?kind=UPGRADE&planId=ENTERPRISE': reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { status: 'ACTIVE', reason: 'RENEWAL_PENDING' } }),
      });
      await userEvent.setup().click(within((await screen.findByRole('table', { name: 'Plans' }), rowOf(/Enterprise/))).getByRole('button', { name: 'Upgrade' }));
      expect(await screen.findByText('Your renewal has not started yet. You can add seats, projects or a plan change once the new period begins.')).toBeInTheDocument();
    });

    it('another BILLING_ACTION_UNAVAILABLE reason keeps the generic message', async () => {
      open(PRO_ACTIVE, {
        '/billing/quote?kind=UPGRADE&planId=ENTERPRISE': reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { status: 'ACTIVE', reason: 'NOT_AN_UPGRADE' } }),
      });
      await userEvent.setup().click(within((await screen.findByRole('table', { name: 'Plans' }), rowOf(/Enterprise/))).getByRole('button', { name: 'Upgrade' }));
      expect(await screen.findByText(/This billing action is not available for your subscription right now/)).toBeInTheDocument();
    });

    it('Arabic: the scheduled line and the Undo button', async () => {
      await setLocale('ar');
      open(PRO_ACTIVE, {}, SCHEDULED);
      expect(await screen.findByTestId('cancel-scheduled')).toHaveTextContent('يُلغى الاشتراك في 2026-12-30، ويبقى لك الوصول الكامل حتى ذلك الحين');
      expect(screen.getByRole('button', { name: 'التراجع عن الإلغاء' })).toBeInTheDocument();
    });
  });

  // M18 T3 (audit-carry B3): the card follows the shared rule the API applies, not a copy of it.
  it('the export card is shown exactly when the shared exportAllowed says so', async () => {
    const spy = vi.mocked(exportAllowed);
    try {
      spy.mockImplementation(() => false);
      open(CANCELLED);
      await screen.findByTestId('billing-status');
      expect(spy).toHaveBeenCalledWith('CANCELLED');
      expect(screen.queryByRole('button', { name: 'Request data export' })).not.toBeInTheDocument();
      cleanup();
      spy.mockImplementation(() => true);
      open(PRO_ACTIVE);
      expect(await screen.findByRole('button', { name: 'Request data export' })).toBeInTheDocument();
    } finally {
      spy.mockImplementation(sharedExport.actual!);
    }
  });

  it('the data export is offered only when CANCELLED and not yet requested', async () => {
    const mock = open(CANCELLED, { '/billing/export-request': reply(200, summaryOf(CANCELLED, { exportRequestedAt: '2026-12-04T08:00:00.000Z' })) });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Request data export' }));
    await waitFor(() => expect(posts(mock, '/billing/export-request')).toHaveLength(1));
    expect(await screen.findByText(/Your data export has been requested/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request data export' })).not.toBeInTheDocument();
  });

  // M17-f: a read-only company takes one export without cancelling.
  it('READ_ONLY: the export card says so, and requesting posts once', async () => {
    const mock = open(READ_ONLY, { '/billing/export-request': reply(200, summaryOf(READ_ONLY, { exportRequestedAt: '2026-12-04T08:00:00.000Z' })) });
    expect(await screen.findByText('Your company is read-only. You can ask for one export of your data without cancelling.')).toBeInTheDocument();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Request data export' }));
    await waitFor(() => expect(posts(mock, '/billing/export-request')).toHaveLength(1));
    expect(await screen.findByText(/Your data export has been requested/)).toBeInTheDocument();
  });

  it('CANCELLED keeps the general intro, which says paying again reactivates; READ_ONLY already requested or used offers no button', async () => {
    open(CANCELLED);
    expect(await screen.findByText("You can ask for one export of your company's data. You can pay again at any time to reactivate.")).toBeInTheDocument();
    expect(screen.queryByText(/Your company is read-only\. You can ask/)).not.toBeInTheDocument();
  });

  it.each([
    ['already requested', { exportRequestedAt: '2026-12-04T08:00:00.000Z' }],
    ['already used', { exportUsed: true }],
  ])('READ_ONLY %s: no export button', async (_name, over) => {
    open(READ_ONLY, {}, over);
    await screen.findByTestId('billing-status');
    expect(screen.queryByRole('button', { name: 'Request data export' })).not.toBeInTheDocument();
  });

  it.each([
    ['ACTIVE', PRO_ACTIVE, {}],
    ['already requested', CANCELLED, { exportRequestedAt: '2026-12-04T08:00:00.000Z' }],
    ['already used', CANCELLED, { exportUsed: true }],
  ])('no export button when %s', async (_name, subscription, over) => {
    open(subscription, {}, over);
    await screen.findByRole('heading', { name: 'Billing' });
    await screen.findByTestId('billing-status');
    expect(screen.queryByRole('button', { name: 'Request data export' })).not.toBeInTheDocument();
  });

  it('read-only (READ_ONLY): paying and renewing stay open, plan changes are not offered', async () => {
    open(READ_ONLY, {}, {}, [invoice()]);
    const reason = await screen.findAllByTestId('read-only-reason');
    expect(reason.length).toBeGreaterThan(0);
    expect(within((await screen.findByRole('table', { name: 'Plans' }), rowOf(/Basic/))).queryByRole('button', { name: 'Downgrade' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Pay INV-000007' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Renew now' })).toBeEnabled();
  });

  // C20 (P-b, D-131): every invoice row downloads its PDF, and a read-only company still may.
  describe('invoice PDF', () => {
    const PDF = `/billing/invoices/${INV}.pdf`;

    it('each invoice row downloads its PDF under the server filename', async () => {
      const { saved } = spyOnSave();
      const mock = open(PRO_ACTIVE, { [PDF]: fileReply('invoice-INV-000007_2026-12-01.pdf') }, {}, [invoice({ status: 'PAID' })]);
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Download INV-000007 as PDF' }));
      await waitFor(() => expect(saved).toEqual(['invoice-INV-000007_2026-12-01.pdf']));
      expect(callsTo(mock, PDF)).toHaveLength(1);
    });

    it.each([['READ_ONLY', READ_ONLY], ['CANCELLED', CANCELLED]] as const)('%s: the download stays open and is made', async (_name, status) => {
      const { saved } = spyOnSave();
      const mock = open(status, { [PDF]: fileReply('invoice-INV-000007_2026-12-01.pdf') }, {}, [invoice({ status: 'PAID' })]);
      const button = await screen.findByRole('button', { name: 'Download INV-000007 as PDF' });
      expect(button).toBeEnabled();
      await userEvent.setup().click(button);
      await waitFor(() => expect(saved).toEqual(['invoice-INV-000007_2026-12-01.pdf']));
      expect(callsTo(mock, PDF)).toHaveLength(1);
    });

    it('only the row being downloaded shows busy; the others wait (T16 minor)', async () => {
      const { saved } = spyOnSave();
      const gate = deferred<ReturnType<typeof fileReply>>();
      open(PRO_ACTIVE, { [PDF]: () => gate.promise }, {}, [
        invoice({ status: 'PAID' }),
        invoice({ id: 'i2', number: 8, displayNumber: 'INV-000008', status: 'PAID' }),
      ]);
      const mine = await screen.findByRole('button', { name: 'Download INV-000007 as PDF' });
      const other = screen.getByRole('button', { name: 'Download INV-000008 as PDF' });
      await userEvent.setup().click(mine);
      await waitFor(() => expect(mine).toHaveAttribute('aria-busy', 'true'));
      expect(other).not.toHaveAttribute('aria-busy');
      expect(other).toBeDisabled();
      gate.resolve(fileReply('invoice-INV-000007_2026-12-01.pdf'));
      await waitFor(() => expect(saved).toEqual(['invoice-INV-000007_2026-12-01.pdf']));
      await waitFor(() => expect(mine).not.toHaveAttribute('aria-busy'));
      expect(other).toBeEnabled();
    });

    it('an invoice loaded with Load more downloads too', async () => {
      const { saved } = spyOnSave();
      open(PRO_ACTIVE, {
        '/billing/invoices?limit=50': reply(200, { invoices: [invoice({ id: 'i2', number: 8, displayNumber: 'INV-000008', status: 'PAID' })], nextCursor: 'c2' }),
        '/billing/invoices?limit=50&cursor=c2': reply(200, { invoices: [invoice({ status: 'VOID' })], nextCursor: null }),
        [PDF]: fileReply('invoice-INV-000007_2026-12-01.pdf'),
      });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Load more' }));
      await u.click(await screen.findByRole('button', { name: 'Download INV-000007 as PDF' }));
      await waitFor(() => expect(saved).toEqual(['invoice-INV-000007_2026-12-01.pdf']));
    });
  });

  it('ACTIVE but not writable: Upgrade, Downgrade and Buy are disabled with the reason', async () => {
    open({ ...PRO_ACTIVE, writable: false });
    await screen.findByRole('table', { name: 'Plans' });
    expect(within(rowOf(/Enterprise/)).getByRole('button', { name: 'Upgrade' })).toBeDisabled();
    expect(within(rowOf(/Basic/)).getByRole('button', { name: 'Downgrade' })).toBeDisabled();
    expect(await screen.findByRole('button', { name: 'Buy extra seats for Westlands Tower' })).toBeDisabled();
    expect((await screen.findAllByTestId('read-only-reason')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Renew now' })).toBeEnabled();
  });

  it('CANCELLED can resubscribe: Renew now and Renew on this plan post /billing/checkout', async () => {
    const mock = open(CANCELLED, { '/billing/checkout': reply(200, invoice()) });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Renew now' }));
    await waitFor(() => expect(posts(mock, '/billing/checkout')).toHaveLength(1));
    expect(bodyOf(posts(mock, '/billing/checkout')[0])).toEqual({ planId: 'PROFESSIONAL', interval: 'MONTHLY' });
    await u.click(within(rowOf(/Basic/)).getByRole('button', { name: 'Renew on this plan' }));
    await waitFor(() => expect(posts(mock, '/billing/checkout')).toHaveLength(2));
    expect(bodyOf(posts(mock, '/billing/checkout')[1])).toEqual({ planId: 'BASIC', interval: 'MONTHLY' });
  });

  it('a role other than MANAGEMENT is sent away from /settings/billing and no billing call is made', async () => {
    const mock = stubApi({ '/auth/refresh': sessionAs('STORES_MANAGER'), '/me': meReply(PRO_ACTIVE) });
    render(
      <AuthProvider>
        <SubscriptionProvider>
          <MemoryRouter initialEntries={['/settings/billing']}><AppRoutes /></MemoryRouter>
        </SubscriptionProvider>
      </AuthProvider>,
    );
    // The sidebar's link (the bottom bar has one of that name too, M23).
    await within(await screen.findByRole('navigation', { name: 'Main navigation' })).findByRole('link', { name: 'Dashboard' });
    expect(screen.queryByRole('heading', { name: 'Billing' })).not.toBeInTheDocument();
    expect(callsTo(mock, '/billing/summary')).toHaveLength(0);
  });

  it('ACTIVE extra seats: quotes, then posts, then offers the invoice', async () => {
    const mock = open(PRO_ACTIVE, {
      ['/billing/quote?kind=EXTRA_SEAT&projectId=' + P1 + '&qty=2']: reply(200, {
        kind: 'EXTRA_SEAT', amountKes: 800, planId: 'PROFESSIONAL', interval: 'MONTHLY', periodStartsAt: null, periodEndsAt: '2026-12-30T00:00:00.000Z',
      }),
      '/billing/extra-seats': reply(200, invoice({ kind: 'EXTRA_SEAT', amountKes: 800, effect: { projectId: P1, qty: 2 } })),
    });
    const u = userEvent.setup();
    const qty = await screen.findByLabelText('Extra seats for Westlands Tower');
    await u.clear(qty);
    await u.type(qty, '2');
    await u.click(screen.getByRole('button', { name: 'Buy extra seats for Westlands Tower' }));
    expect(await screen.findByText(/KES 800/)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Confirm and create invoice' }));
    await waitFor(() => expect(posts(mock, '/billing/extra-seats')).toHaveLength(1));
    expect(bodyOf(posts(mock, '/billing/extra-seats')[0])).toEqual({ projectId: P1, qty: 2 });
  });

  it('TRIALING tells the user seats are changed on the Projects screen', async () => {
    open(PRO_TRIAL);
    expect(await screen.findByText(/free during the trial/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Extra seats for Westlands Tower')).not.toBeInTheDocument();
  });

  describe('extra projects (M8)', () => {
    const ENT_ACTIVE = sub({ planId: 'ENTERPRISE' });
    const BASIC_ACTIVE = sub({ planId: 'BASIC' });

    it.each([['BASIC', BASIC_ACTIVE], ['PROFESSIONAL', PRO_ACTIVE], ['ENTERPRISE', ENT_ACTIVE]])('%s shows the section with the price and the purchased count', async (_id, subscription) => {
      open(subscription, {}, { extraProjects: 3 });
      expect(await screen.findByRole('heading', { name: 'Extra projects' })).toBeInTheDocument();
      expect(screen.getByText(/KES 5,000 per project per month/)).toBeInTheDocument();
      expect(screen.getByText('3 purchased')).toBeInTheDocument();
    });

    it('every plan row shows the KES price with the USD reference under it', async () => {
      open(PRO_ACTIVE);
      await screen.findByRole('table', { name: 'Plans' });
      const ent = within(rowOf(/Enterprise/));
      expect(ent.getByText('KES 30,000')).toBeInTheDocument();
      expect(ent.getByText('≈ $230')).toBeInTheDocument();
      expect(ent.getByText('≈ $2,300')).toBeInTheDocument();
      expect(within(rowOf(/Basic/)).getByText('≈ $75')).toBeInTheDocument();
      expect(within(rowOf(/Professional/)).getByText('≈ $1,400')).toBeInTheDocument();
      expect(ent.getByText('≈ $40')).toBeInTheDocument();
      expect(ent.getByText('≈ $15')).toBeInTheDocument();
    });

    it('the plans table has an extra-project column with each price', async () => {
      open(PRO_ACTIVE);
      await screen.findByRole('table', { name: 'Plans' });
      expect(screen.getByRole('columnheader', { name: 'Extra project' })).toBeInTheDocument();
      for (const name of [/Basic/, /Professional/, /Enterprise/]) {
        expect(within(rowOf(name)).getAllByText('KES 5,000').length).toBeGreaterThan(0);
      }
      expect(within(rowOf(/Enterprise/)).queryByText('Unlimited')).not.toBeInTheDocument();
    });

    it('ACTIVE: buying 2 quotes, posts qty 2 once confirmed, then offers the invoice', async () => {
      const mock = open(PRO_ACTIVE, {
        '/billing/quote?kind=EXTRA_PROJECT&qty=2': reply(200, {
          kind: 'EXTRA_PROJECT', amountKes: 10000, planId: 'PROFESSIONAL', interval: 'MONTHLY', periodStartsAt: null, periodEndsAt: '2026-12-30T00:00:00.000Z',
        }),
        '/billing/extra-projects': reply(200, invoice({ kind: 'EXTRA_PROJECT', amountKes: 10000, effect: { qty: 2 } })),
      });
      const u = userEvent.setup();
      const qty = await screen.findByLabelText('Extra projects to buy');
      await u.clear(qty);
      await u.type(qty, '2');
      await u.click(screen.getByRole('button', { name: 'Buy extra projects' }));
      expect(await screen.findByText(/KES 10,000/, { selector: 'p' })).toBeInTheDocument();
      expect(posts(mock, '/billing/extra-projects')).toHaveLength(0);
      await u.click(screen.getByRole('button', { name: 'Confirm and create invoice' }));
      await waitFor(() => expect(posts(mock, '/billing/extra-projects')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/billing/extra-projects')[0])).toEqual({ qty: 2 });
      expect(await screen.findByRole('region', { name: 'Pay invoice INV-000007' })).toBeInTheDocument();
    });

    it('refuses a quantity outside 1 to 50 without a call', async () => {
      const mock = open(PRO_ACTIVE);
      const u = userEvent.setup();
      const qty = await screen.findByLabelText('Extra projects to buy');
      await u.clear(qty);
      await u.type(qty, '51');
      await u.click(screen.getByRole('button', { name: 'Buy extra projects' }));
      expect(await screen.findByText('Enter a whole number from 1 to 50.')).toBeInTheDocument();
      expect(callsTo(mock, '/billing/quote')).toHaveLength(0);
    });

    it('TRIALING: the number is saved through PUT /billing/extra-projects, with no payment', async () => {
      const mock = open(PRO_TRIAL, {
        '/billing/extra-projects': reply(200, { extraProjects: 4 }),
      });
      const u = userEvent.setup();
      const field = await screen.findByLabelText('Number of extra projects');
      await u.clear(field);
      await u.type(field, '4');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(callsTo(mock, '/billing/extra-projects').filter(([, i]) => i?.method === 'PUT')).toHaveLength(1));
      expect(bodyOf(callsTo(mock, '/billing/extra-projects')[0])).toEqual({ extraProjects: 4 });
      expect(screen.queryByRole('button', { name: 'Buy extra projects' })).not.toBeInTheDocument();
    });

    it('shows the server refusal when lowering below the projects in use', async () => {
      open(PRO_TRIAL, {
        '/billing/extra-projects': reply(409, { code: 'EXTRA_PROJECTS_IN_USE', details: { active: 12, max: 11 } }),
      }, { extraProjects: 2 });
      const u = userEvent.setup();
      const field = await screen.findByLabelText('Number of extra projects');
      await u.clear(field);
      await u.type(field, '0');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
    });

    it('READ_ONLY with extra projects: Lower stays enabled and PUTs; a raise is refused on the page and Buy is not offered', async () => {
      const mock = open(READ_ONLY, { '/billing/extra-projects': reply(200, { extraProjects: 1 }) }, { extraProjects: 3 });
      const u = userEvent.setup();
      const field = await screen.findByLabelText('Lower the number of extra projects');
      expect(screen.queryByRole('button', { name: 'Buy extra projects' })).not.toBeInTheDocument();
      const lower = screen.getByRole('button', { name: 'Lower' });
      expect(lower).toBeEnabled();
      await u.clear(field);
      await u.type(field, '5');
      await u.click(lower);
      expect(await screen.findByText(/To add more, buy them/)).toBeInTheDocument();
      expect(callsTo(mock, '/billing/extra-projects')).toHaveLength(0);
      await u.clear(field);
      await u.type(field, '1');
      await u.click(lower);
      await waitFor(() => expect(bodyOf(callsTo(mock, '/billing/extra-projects')[0])).toEqual({ extraProjects: 1 }));
    });

    it('ACTIVE with extra projects: lowering is offered and saves through PUT', async () => {
      const mock = open(PRO_ACTIVE, { '/billing/extra-projects': reply(200, { extraProjects: 1 }) }, { extraProjects: 3 });
      const u = userEvent.setup();
      const field = await screen.findByLabelText('Lower the number of extra projects');
      await u.clear(field);
      await u.type(field, '1');
      await u.click(screen.getByRole('button', { name: 'Lower' }));
      await waitFor(() => expect(bodyOf(callsTo(mock, '/billing/extra-projects')[0])).toEqual({ extraProjects: 1 }));
    });
  });

  it('Renew now creates a checkout invoice for the current plan and chosen interval', async () => {
    const mock = open(PRO_ACTIVE, { '/billing/checkout': reply(200, invoice()) });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Renew now' }));
    await waitFor(() => expect(posts(mock, '/billing/checkout')).toHaveLength(1));
    expect(bodyOf(posts(mock, '/billing/checkout')[0])).toEqual({ planId: 'PROFESSIONAL', interval: 'MONTHLY' });
    expect(await screen.findByRole('region', { name: 'Pay invoice INV-000007' })).toBeInTheDocument();
  });

  describe('I1: back from the card page (the provider returns to /settings/billing?ref=...)', () => {
    const REF = `rsd_${INV.replace(/-/g, '')}_2`;

    it.each([
      ['ref (ours, with what a provider appends)', `?ref=${REF}&trxref=${REF}&reference=${REF}`],
      ['reference only', `?reference=${REF}`],
    ])('%s: opens that invoice confirming the payment, polls, and re-reads /me when PAID', async (_name, query) => {
      let polls = 0;
      const mock = open(READ_ONLY, {
        [`/billing/invoices/${INV}`]: () => reply(200, invoice({ status: ++polls >= 2 ? 'PAID' : 'OPEN' })),
      }, {}, [invoice()], 'MANAGEMENT', `/settings/billing${query}`);
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const panel = await screen.findByRole('region', { name: 'Pay invoice INV-000007' });
      expect(within(panel).getByText('Confirming your payment with the provider…')).toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Send payment request' })).not.toBeInTheDocument();
      const meBefore = callsTo(mock, '/me').length;
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(await screen.findByText('Payment received. Thank you.')).toBeInTheDocument();
      expect(callsTo(mock, '/me').length).toBeGreaterThan(meBefore);
      expect(posts(mock, `/billing/invoices/${INV}/pay`)).toHaveLength(0);
    });

    it('a reference that names no invoice of this company opens nothing', async () => {
      const mock = open(READ_ONLY, {
        '/billing/invoices/ffffffff-ffff-ffff-ffff-ffffffffffff': reply(404, { code: 'NOT_FOUND', message: 'Not found', requestId: 'r' }),
      }, {}, [invoice()], 'MANAGEMENT', '/settings/billing?ref=rsd_ffffffffffffffffffffffffffffffff_1');
      await screen.findByRole('table', { name: 'Plans' });
      await waitFor(() => expect(callsTo(mock, '/billing/invoices/ffffffff-ffff-ffff-ffff-ffffffffffff')).toHaveLength(1));
      expect(screen.queryByRole('region', { name: /Pay invoice/ })).not.toBeInTheDocument();
    });

    // M15 Task 13 fix round 1 (M3): the invoices card holds one page; an older invoice is still found.
    it('an invoice not on the loaded page is taken from the summary\'s open invoices', async () => {
      const mock = open(READ_ONLY, {
        '/billing/summary': reply(200, { ...summaryOf(READ_ONLY), openInvoices: [invoice()] }),
        [`/billing/invoices/${INV}`]: reply(200, invoice()),
      }, {}, [], 'MANAGEMENT', `/settings/billing?ref=${REF}`);
      expect(await screen.findByRole('region', { name: 'Pay invoice INV-000007' })).toBeInTheDocument();
      expect(screen.getByText('Confirming your payment with the provider…')).toBeInTheDocument();
      expect(callsTo(mock, '/billing/invoices?limit=50')).toHaveLength(1);
      // Found in the summary: not read on its own (the panel's poll comes later, every 3 s).
      expect(callsTo(mock, `/billing/invoices/${INV}`)).toHaveLength(0);
    });

    it('an invoice on neither the page nor the summary is read on its own', async () => {
      const mock = open(READ_ONLY, { [`/billing/invoices/${INV}`]: reply(200, invoice()) }, {}, [], 'MANAGEMENT', `/settings/billing?ref=${REF}`);
      expect(await screen.findByRole('region', { name: 'Pay invoice INV-000007' })).toBeInTheDocument();
      expect(screen.getByText('Confirming your payment with the provider…')).toBeInTheDocument();
      expect(callsTo(mock, `/billing/invoices/${INV}`).length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('I3: an open renewal invoice is paid, not replaced', () => {
    it('READ_ONLY with an OPEN SUBSCRIPTION invoice: the Renew section offers Pay on it, which posts no checkout', async () => {
      const mock = open(READ_ONLY, {
        '/billing/checkout': reply(200, invoice()),
        '/billing/summary': reply(200, { ...summaryOf(READ_ONLY), openInvoices: [invoice()] }),
      }, {}, [invoice()]);
      const u = userEvent.setup();
      const renew = within(await screen.findByRole('region', { name: 'Renew or pay now' }));
      expect(renew.getByText(/INV-000007/)).toBeInTheDocument();
      await u.click(renew.getByRole('button', { name: 'Pay the open renewal invoice INV-000007' }));
      expect(await screen.findByRole('region', { name: 'Pay invoice INV-000007' })).toBeInTheDocument();
      expect(posts(mock, '/billing/checkout')).toHaveLength(0);
    });

    it('without an open renewal invoice the Renew section offers only Renew now', async () => {
      open(READ_ONLY, {
        '/billing/summary': reply(200, { ...summaryOf(READ_ONLY), openInvoices: [invoice({ kind: 'EXTRA_SEAT' })] }),
      }, {}, [invoice({ kind: 'EXTRA_SEAT' })]);
      const renew = within(await screen.findByRole('region', { name: 'Renew or pay now' }));
      expect(renew.queryByRole('button', { name: /Pay the open renewal invoice/ })).not.toBeInTheDocument();
      expect(renew.getByRole('button', { name: 'Renew now' })).toBeEnabled();
    });
  });
});
