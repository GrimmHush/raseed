import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportAllowed, type SubscriptionStatusValue } from '@raseed/shared';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, callsToPath, fileReply, reply, spyOnSave, stubApi } from '../test/stubApi';
import { App } from '../App';
import { PlatformApp } from './PlatformApp';
import { clearRecentRequestIds, recentRequestIds } from '../api/client';
import { getPlatformToken, resetPlatformSession, setPlatformSession } from './platformClient';

// M18 T3 (audit-carry B3): the real shared `exportAllowed`, spied on, so a test can show the detail page calls it.
const sharedExport = vi.hoisted(() => ({ actual: null as null | ((status: SubscriptionStatusValue) => boolean) }));
vi.mock('@raseed/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@raseed/shared')>();
  sharedExport.actual = actual.exportAllowed;
  return { ...actual, exportAllowed: vi.fn(actual.exportAllowed) };
});

const COMPANY = '11111111-1111-4111-8111-111111111111';
const INVOICE = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'platform-secret-token';

const row = (over: Record<string, unknown> = {}) => ({
  id: COMPANY,
  name: 'Acme Builders',
  createdAt: '2026-10-01T08:00:00.000Z',
  status: 'ACTIVE',
  planId: 'PROFESSIONAL',
  interval: 'MONTHLY',
  trialEndsAt: null,
  periodEndsAt: '2026-12-20T00:00:00.000Z',
  graceEndsAt: null,
  daysLeft: 16,
  cancelledAt: null,
  cancelsAt: null,
  openInvoiceTotalKes: 15000,
  exportRequestedAt: null,
  exportUsed: false,
  country: 'KE',
  ...over,
});

const detail = (company = row()) => ({
  company,
  invoices: [
    {
      id: INVOICE, number: 7, displayNumber: 'INV-000007', kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 15000,
      effect: {}, description: 'Professional, monthly', createdAt: '2026-12-01T08:00:00.000Z', paidAt: null, voidedAt: null,
    },
  ],
  payments: [],
  paymentEvents: [],
  paddle: { subscription: null, subscriptionId: null, payments: [], unapplied: {} },
  counts: { projects: 4, activeProjects: 3, users: 9, activeUsers: 8, seatCapacity: 30 },
});

const paddle = {
  subscription: { status: 'active', nextBilledAt: '2027-01-22T10:00:00.000Z', cancelsAt: null },
  subscriptionId: 'sub_1',
  payments: [
    { id: 'p1', invoiceNumber: '1-1', origin: 'api', currency: 'USD', netMinor: 9000, taxMinor: 1440, totalMinor: 10440, paidAt: '2026-12-22T10:00:00.000Z', adjustments: [{ action: 'refund', status: 'approved', totalMinor: 10440 }] },
    { id: 'p2', invoiceNumber: null, origin: 'web', currency: 'USD', netMinor: 7500, taxMinor: 0, totalMinor: 7500, paidAt: '2026-12-21T10:00:00.000Z', adjustments: [] },
  ],
  unapplied: { p2: 'NOT_OUR_CHECKOUT' },
};

const unmatched = { events: [{ provider: 'paystack', eventId: 'evt_1', reference: 'ref-zzz', outcome: 'UNMATCHED', receivedAt: '2026-12-03T10:00:00.000Z' }] };
/** One page of GET /platform/companies?limit= (M15 Task 13, D-129). */
const list = (...companies: unknown[]) => reply(200, { companies, nextCursor: null });

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/platform/*" element={<PlatformApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

function signedIn() {
  setPlatformSession(TOKEN, { id: 'a', email: 'op@raseed.test', name: 'Op' });
}

describe('PlatformApp', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    resetPlatformSession();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('sign-in', () => {
    it('keeps the token in memory only and sends it as a Bearer token', async () => {
      // M10 gap 7: the password gives a step token; the session comes from the second factor.
      const api = stubApi({
        '/platform/auth/login': reply(200, { status: 'MFA_REQUIRED', mfaToken: 'mfa-step-token' }),
        '/platform/auth/mfa/verify': reply(200, { accessToken: TOKEN, expiresIn: 3600, admin: { id: 'a', email: 'op@raseed.test', name: 'Op' } }),
        '/platform/companies': list(row()),
        '/platform/payment-events/unmatched': reply(200, { events: [] }),
      });
      renderAt('/platform/login');

      await userEvent.type(screen.getByLabelText('Email'), 'op@raseed.test');
      await userEvent.type(screen.getByLabelText('Password'), 'a long operator password');
      await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      expect(getPlatformToken()).toBeNull();
      await userEvent.type(await screen.findByLabelText('Authentication code'), '123456');
      await userEvent.click(screen.getByRole('button', { name: 'Verify' }));

      expect(await screen.findByText('Acme Builders')).toBeInTheDocument();
      expect(bodyOf(callsTo(api, '/platform/auth/login')[0])).toEqual({ email: 'op@raseed.test', password: 'a long operator password' });
      expect(getPlatformToken()).toBe(TOKEN);
      expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN);
      expect(JSON.stringify({ ...sessionStorage })).not.toContain(TOKEN);
      const headers = (callsToPath(api, '/platform/companies')[0]![1] as RequestInit).headers as Record<string, string>;
      expect(headers['authorization']).toBe(`Bearer ${TOKEN}`);
    });

    it('shows a translated error for wrong credentials and keeps no token', async () => {
      stubApi({ '/platform/auth/login': reply(401, { code: 'INVALID_CREDENTIALS' }) });
      renderAt('/platform/login');
      await userEvent.type(screen.getByLabelText('Email'), 'op@raseed.test');
      await userEvent.type(screen.getByLabelText('Password'), 'wrong');
      await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('The email, phone number or password isn\'t right. Check them and try again.');
      expect(getPlatformToken()).toBeNull();
    });

    it('sends a signed-out visitor to the login page', async () => {
      stubApi();
      renderAt('/platform');
      expect(await screen.findByRole('heading', { name: 'Platform sign-in' })).toBeInTheDocument();
    });

    it('goes back to the login page when the API answers 401', async () => {
      signedIn();
      stubApi({
        '/platform/companies': reply(401, { code: 'UNAUTHENTICATED' }),
        '/platform/payment-events/unmatched': reply(401, { code: 'UNAUTHENTICATED' }),
      });
      renderAt('/platform');
      expect(await screen.findByRole('heading', { name: 'Platform sign-in' })).toBeInTheDocument();
      expect(getPlatformToken()).toBeNull();
    });

    // Final review Minor 4 (D-167): Sign out is deliberate, so the request ids go; a 401 keeps them (control).
    it('Sign out clears the request ids a problem report would quote', async () => {
      clearRecentRequestIds();
      const RID = '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f72';
      signedIn();
      stubApi({
        '/platform/companies': { ...list(row()), headers: new Headers({ 'x-request-id': RID }) },
        '/platform/payment-events/unmatched': reply(200, { events: [] }),
      });
      renderAt('/platform');
      expect(await screen.findByText('Acme Builders')).toBeInTheDocument();
      expect(recentRequestIds()).toContain(RID);
      await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      expect(await screen.findByRole('heading', { name: 'Platform sign-in' })).toBeInTheDocument();
      expect(getPlatformToken()).toBeNull();
      expect(recentRequestIds()).toEqual([]);
    });

    it('control: a 401 forgets the token but keeps the request ids (D-167)', async () => {
      clearRecentRequestIds();
      const RID = '3f2a9c1e-7b4d-4e8a-9f10-2b3c4d5e6f73';
      signedIn();
      stubApi({
        '/platform/companies': { ...reply(401, { code: 'UNAUTHENTICATED' }), headers: new Headers({ 'x-request-id': RID }) },
        '/platform/payment-events/unmatched': reply(401, { code: 'UNAUTHENTICATED' }),
      });
      renderAt('/platform');
      expect(await screen.findByRole('heading', { name: 'Platform sign-in' })).toBeInTheDocument();
      expect(getPlatformToken()).toBeNull();
      expect(recentRequestIds()).toContain(RID);
    });

    it('does not start the tenant session: no refresh and no /me call', async () => {
      const api = stubApi();
      renderAt('/platform/login');
      await screen.findByRole('heading', { name: 'Platform sign-in' });
      expect(api.mock.calls.filter(([url]) => /\/auth\/refresh|\/me/.test(String(url)))).toHaveLength(0);
    });
  });

  describe('companies', () => {
    it('lists each company with its status, days left and the unmatched events', async () => {
      signedIn();
      stubApi({
        '/platform/companies': list(
          row(),
          row({ id: '33333333-3333-4333-8333-333333333333', name: 'Trial Co', status: 'TRIALING', daysLeft: 1 }),
          row({ id: '44444444-4444-4444-8444-444444444444', name: 'Late Co', status: 'READ_ONLY', daysLeft: null, openInvoiceTotalKes: 0 }),
          row({ id: '55555555-5555-4555-8555-555555555555', name: 'Gone Co', status: 'CANCELLED', daysLeft: null }),
        ),
        '/platform/payment-events/unmatched': reply(200, unmatched),
      });
      renderAt('/platform');

      const rows = await screen.findAllByRole('row');
      const text = (name: string) => rows.find((r) => r.textContent?.includes(name))!.textContent;
      expect(text('Acme Builders')).toContain('Active');
      expect(text('Acme Builders')).toContain('16 days');
      expect(text('Acme Builders')).toContain('KES 15,000');
      expect(text('Trial Co')).toContain('Trialing');
      expect(text('Trial Co')).toContain('1 day');
      expect(text('Late Co')).toContain('Read-only');
      expect(text('Gone Co')).toContain('Cancelled');
      expect(await screen.findByText('ref-zzz')).toBeInTheDocument();
    });

    it('finds a company by name and narrows the list to those that need attention', async () => {
      signedIn();
      stubApi({
        '/platform/companies': reply(200, { companies: [
          row(),
          row({ id: '33333333-3333-4333-8333-333333333333', name: 'Trial Co', status: 'TRIALING', trialEndsAt: '2026-12-05T00:00:00.000Z', daysLeft: 1 }),
          row({ id: '44444444-4444-4444-8444-444444444444', name: 'Late Co', status: 'GRACE', daysLeft: 3 }),
          row({ id: '55555555-5555-4555-8555-555555555555', name: 'Gone Co', status: 'CANCELLED', daysLeft: 0, exportRequestedAt: '2026-12-02T08:00:00.000Z' }),
          row({ id: '66666666-6666-4666-8666-666666666666', name: 'New Co', status: 'TRIALING', daysLeft: 6 }),
        ], nextCursor: 'more' }),
        '/platform/payment-events/unmatched': reply(200, { events: [] }),
      });
      renderAt('/platform');
      const names = () => screen.getAllByRole('rowheader').map((h) => h.textContent);
      await screen.findByText('Acme Builders');
      expect(names()).toHaveLength(5);
      expect(screen.getByText('Wants its data')).toBeInTheDocument();
      // No events: no section about them.
      expect(screen.queryByText('Unmatched payment events')).not.toBeInTheDocument();

      await userEvent.selectOptions(screen.getByLabelText('Show'), 'Need attention (3)');
      expect(names()).toEqual(['Trial Co', 'Late Co', 'Gone Co']);
      // More are on the server: the page says what it looked through.
      expect(screen.getByText('Looking through the 5 companies loaded so far.')).toBeInTheDocument();
      await userEvent.type(screen.getByLabelText('Find a company'), 'LATE');
      expect(names()).toEqual(['Late Co']);
      await userEvent.type(screen.getByLabelText('Find a company'), 'x');
      expect(screen.getByText('No company matches.')).toBeInTheDocument();
    });

    it('M17-q: a scheduled cancel shows "Cancels on <date>" under the status; none without one', async () => {
      signedIn();
      stubApi({
        '/platform/companies': list(
          row({ cancelsAt: '2026-12-20T00:00:00.000Z', cancelledAt: '2026-12-02T08:00:00.000Z' }),
          row({ id: '33333333-3333-4333-8333-333333333333', name: 'Staying Co' }),
        ),
        '/platform/payment-events/unmatched': reply(200, unmatched),
      });
      renderAt('/platform');
      const rows = await screen.findAllByRole('row');
      const rowOf = (name: string) => rows.find((r) => r.textContent?.includes(name))!;
      expect(within(rowOf('Acme Builders')).getByTestId('cancels-on')).toHaveTextContent('Cancels on 2026-12-20');
      expect(within(rowOf('Staying Co')).queryByTestId('cancels-on')).toBeNull();
    });

    it('Load more fetches the next page (M15 Task 13, C12, D-129)', async () => {
      signedIn();
      const api = stubApi({
        '/platform/companies?limit=50': reply(200, { companies: [row()], nextCursor: 'c2' }),
        '/platform/companies?limit=50&cursor=c2': reply(200, { companies: [row({ id: '33333333-3333-4333-8333-333333333333', name: 'Older Co' })], nextCursor: null }),
        '/platform/payment-events/unmatched': reply(200, { events: [] }),
      });
      renderAt('/platform');
      const table = await screen.findByRole('table', { name: 'Companies' });
      expect(within(table).getAllByRole('link').map((a) => a.textContent)).toEqual(['Acme Builders']);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(within(table).getAllByRole('link').map((a) => a.textContent)).toEqual(['Acme Builders', 'Older Co']));
      expect(callsTo(api, '/platform/companies?limit=50&cursor=c2')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });

    it('aligns money to the end, header and cell (checklist 06)', async () => {
      signedIn();
      stubApi({ '/platform/companies': list(row()), '/platform/payment-events/unmatched': reply(200, { events: [] }) });
      renderAt('/platform');
      const cell = await screen.findByText('KES 15,000');
      expect(cell.closest('td')).toHaveClass('sm:text-end');
      expect(screen.getByRole('columnheader', { name: 'Open invoices' })).toHaveClass('text-end');
    });

    it('renders Arabic status text and plural forms with Western digits', async () => {
      await setLocale('ar');
      signedIn();
      stubApi({
        '/platform/companies': list(row({ status: 'GRACE', daysLeft: 3 }), row({ id: '33333333-3333-4333-8333-333333333333', name: 'B', daysLeft: 2 })),
        '/platform/payment-events/unmatched': reply(200, { events: [] }),
      });
      renderAt('/platform');
      const rows = await screen.findAllByRole('row');
      expect(rows.some((r) => r.textContent?.includes('فترة سماح') && r.textContent.includes('3 أيام'))).toBe(true);
      expect(rows.some((r) => r.textContent?.includes('يومان'))).toBe(true);
    });
  });

  describe('company detail', () => {
    function stubDetail(company = row(), extra: NonNullable<Parameters<typeof stubApi>[0]> = {}) {
      return stubApi({
        [`/platform/companies/${COMPANY}`]: reply(200, detail(company)),
        ...extra,
      });
    }

    it('M17-q: the detail shows "Cancels on" for a scheduled cancel', async () => {
      signedIn();
      stubDetail(row({ cancelsAt: '2026-12-20T00:00:00.000Z', cancelledAt: '2026-12-02T08:00:00.000Z' }));
      renderAt(`/platform/companies/${COMPANY}`);
      expect(await screen.findByTestId('cancels-on')).toHaveTextContent('Cancels on2026-12-20');
    });

    it('M17: an ACTIVE company with a stale cancelledAt and no cancelsAt shows no Cancelled row; a CANCELLED one does', async () => {
      signedIn();
      stubDetail(row({ cancelledAt: '2026-12-02T08:00:00.000Z' }));
      const view = renderAt(`/platform/companies/${COMPANY}`);
      await screen.findByRole('heading', { name: 'Acme Builders' });
      expect(screen.queryByTestId('cancelled-at')).toBeNull();
      expect(screen.queryByTestId('cancels-on')).toBeNull();
      view.unmount();
      stubDetail(row({ status: 'CANCELLED', daysLeft: null, cancelledAt: '2026-12-02T08:00:00.000Z' }));
      renderAt(`/platform/companies/${COMPANY}`);
      expect(await screen.findByTestId('cancelled-at')).toHaveTextContent('Cancelled2026-12-02');
    });

    it('M31: shows the card subscription, its payments, a refund, and why a payment gave no access', async () => {
      signedIn();
      stubApi({ [`/platform/companies/${COMPANY}`]: reply(200, { ...detail(), paddle }) });
      renderAt(`/platform/companies/${COMPANY}`);
      const card = await screen.findByRole('region', { name: 'Card payments (Paddle)' });
      expect(card).toHaveTextContent('Active, next payment 2027-01-22sub_1');
      // Where a payment came from, in words, not Paddle's code.
      expect(within(card).getByText('First payment')).toBeInTheDocument();
      expect(within(card).getByText('USD 104.40')).toBeInTheDocument();
      expect(within(card).getByText('refund USD 104.40 (approved)')).toBeInTheDocument();
      expect(within(card).getByText('Not applied: NOT_OUR_CHECKOUT')).toBeInTheDocument();
    });

    it('aligns invoice and payment amounts to the end (checklist 06)', async () => {
      signedIn();
      stubApi({
        [`/platform/companies/${COMPANY}`]: reply(200, {
          ...detail(),
          payments: [
            { id: 'p1', paidAt: '2026-12-02T08:00:00.000Z', amountKes: 12000, method: 'BANK_TRANSFER', providerRef: 'BANK-1', applied: true, unappliedReason: null, refundedKes: 2500 },
            { id: 'p2', paidAt: '2026-12-01T08:00:00.000Z', amountKes: 9000, method: 'BANK_TRANSFER', providerRef: 'BANK-2', applied: true, unappliedReason: null, refundedKes: 0 },
          ],
        }),
      });
      renderAt(`/platform/companies/${COMPANY}`);
      const invoices = await screen.findByRole('region', { name: 'Invoices' });
      expect(within(invoices).getByText('KES 15,000').closest('td')).toHaveClass('sm:text-end');
      expect(within(invoices).getByRole('columnheader', { name: 'Amount' })).toHaveClass('text-end');
      const payments = screen.getByRole('region', { name: 'Payments' });
      expect(within(payments).getByText('KES 12,000').closest('td')).toHaveClass('sm:text-end');
      expect(within(payments).getByRole('columnheader', { name: 'Amount' })).toHaveClass('text-end');
      // M17c (C8): the refunded total of a payment, aligned as money; "None" when nothing is refunded.
      expect(within(payments).getByRole('columnheader', { name: 'Refunded' })).toHaveClass('text-end');
      expect(within(payments).getByText('KES 2,500').closest('td')).toHaveClass('sm:text-end');
      const second = within(payments).getByText('BANK-2').closest('tr')!;
      expect(within(second as HTMLElement).getByText('None')).toBeInTheDocument();
    });

    it('validates the payment form before sending anything', async () => {
      signedIn();
      const api = stubDetail();
      renderAt(`/platform/companies/${COMPANY}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Record a payment' }));
      const section = screen.getByRole('dialog', { name: 'Record a payment' });
      await userEvent.click(within(section).getByRole('button', { name: 'Record payment' }));
      expect(await within(section).findByText('Enter the payment reference.')).toBeInTheDocument();
      expect(callsTo(api, `/payments`)).toHaveLength(0);
    });

    it('records a payment and refreshes the company', async () => {
      signedIn();
      const api = stubDetail(row(), {
        [`/platform/companies/${COMPANY}/payments`]: reply(200, { outcome: 'APPLIED', paymentId: INVOICE, invoiceId: INVOICE }),
      });
      renderAt(`/platform/companies/${COMPANY}`);
      const opener = await screen.findByRole('button', { name: 'Record a payment' });
      const detailCalls = () => callsTo(api, `/platform/companies/${COMPANY}`).length;
      expect(detailCalls()).toBe(1);

      await userEvent.click(opener);
      const section = screen.getByRole('dialog', { name: 'Record a payment' });
      await userEvent.type(within(section).getByLabelText('Reference'), 'BANK-123');
      await userEvent.click(within(section).getByRole('button', { name: 'Record payment' }));

      await waitFor(() => expect(callsTo(api, '/payments')).toHaveLength(1));
      const body = bodyOf(callsTo(api, '/payments')[0]);
      expect(body).toMatchObject({ invoiceId: INVOICE, amountKes: 15000, method: 'BANK_TRANSFER', reference: 'BANK-123' });
      expect(typeof body['paidAt']).toBe('string');
      expect(await screen.findByText('Payment recorded.')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => expect(detailCalls()).toBe(2));
    });

    it('says a payment was kept but not applied, as a warning (D-050)', async () => {
      signedIn();
      stubDetail(row(), {
        [`/platform/companies/${COMPANY}/payments`]: reply(200, { outcome: 'UNAPPLIED', paymentId: INVOICE, invoiceId: INVOICE, reason: 'SHORT_PAYMENT' }),
      });
      renderAt(`/platform/companies/${COMPANY}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Record a payment' }));
      await userEvent.type(screen.getByLabelText('Reference'), 'BANK-9');
      await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
      expect(await screen.findByText('Payment recorded but not applied to the invoice.')).toHaveClass('text-warning-700');
    });

    it('a refused payment keeps the dialog and what was typed', async () => {
      signedIn();
      stubDetail(row(), { [`/platform/companies/${COMPANY}/payments`]: reply(500, { code: 'INTERNAL' }) });
      renderAt(`/platform/companies/${COMPANY}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Record a payment' }));
      await userEvent.type(screen.getByLabelText('Reference'), 'BANK-9');
      await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
      expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeInTheDocument();
      expect(screen.getByLabelText('Reference')).toHaveValue('BANK-9');
    });

    it('leaves out what there is none of: no payment to record without an open invoice, no export, no empty lists', async () => {
      signedIn();
      stubApi({ [`/platform/companies/${COMPANY}`]: reply(200, { ...detail(row({ openInvoiceTotalKes: 0 })), invoices: [] }) });
      renderAt(`/platform/companies/${COMPANY}`);
      expect(await screen.findByText('Nothing billed yet.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Record a payment' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Record a setup fee' })).toBeInTheDocument();
      for (const name of ['Data export', 'Invoices', 'Payments']) expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
    });

    it('suggests 20,000 and 30,000 for a setup fee and sends the amount entered', async () => {
      signedIn();
      const api = stubDetail(row(), {
        [`/platform/companies/${COMPANY}/setup-fee`]: reply(201, { id: INVOICE }),
      });
      renderAt(`/platform/companies/${COMPANY}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Record a setup fee' }));
      const section = screen.getByRole('dialog', { name: 'Record a setup fee' });
      const amount = within(section).getByLabelText('Amount (KES)');

      await userEvent.click(within(section).getByRole('button', { name: /20,000/ }));
      expect(amount).toHaveValue('20000');
      expect(within(section).getByLabelText('Includes data migration')).not.toBeChecked();

      await userEvent.click(within(section).getByRole('button', { name: /30,000/ }));
      expect(amount).toHaveValue('30000');
      expect(within(section).getByLabelText('Includes data migration')).toBeChecked();

      await userEvent.type(within(section).getByLabelText('Reference'), 'SF-1');
      await userEvent.click(within(section).getByRole('button', { name: 'Record setup fee' }));
      await waitFor(() => expect(callsTo(api, '/setup-fee')).toHaveLength(1));
      expect(bodyOf(callsTo(api, '/setup-fee')[0])).toMatchObject({ withMigration: true, amountKes: 30000, reference: 'SF-1' });
      expect(await screen.findByText('Setup fee recorded.')).toBeInTheDocument();
    });

    it('offers the export only when it was requested and is unused, and downloads it', async () => {
      signedIn();
      const requested = row({ status: 'CANCELLED', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: false });
      const api = stubDetail(requested, {
        [`/platform/companies/${COMPANY}/export`]: fileReply('raseed-export-11111111-2026-12-04.xlsx', 'application/vnd.ms-excel'),
      });
      const { saved } = spyOnSave();
      renderAt(`/platform/companies/${COMPANY}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Download export' }));
      await waitFor(() => expect(saved).toEqual(['raseed-export-11111111-2026-12-04.xlsx']));
      expect(callsTo(api, '/export')).toHaveLength(1);
      expect((callsTo(api, '/export')[0]![1] as RequestInit).method).toBe('POST');
    });

    it('M17-f: a READ_ONLY company that asked for its export is offered the download', async () => {
      signedIn();
      stubDetail(row({ status: 'READ_ONLY', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: false }));
      renderAt(`/platform/companies/${COMPANY}`);
      expect(await screen.findByRole('button', { name: 'Download export' })).toBeInTheDocument();
    });

    it.each([
      ['not requested', row({ status: 'CANCELLED', exportRequestedAt: null, exportUsed: false })],
      ['READ_ONLY and not requested', row({ status: 'READ_ONLY', exportRequestedAt: null, exportUsed: false })],
      ['GRACE and requested', row({ status: 'GRACE', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: false })],
      ['already used', row({ status: 'CANCELLED', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: true })],
      // M1 (final review): the API refuses an export unless CANCELLED, so a requested export of a company that
      // has since resubscribed is not offered.
      ['requested but the company is not cancelled', row({ status: 'ACTIVE', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: false })],
    ])('shows no export button when %s', async (_name, company) => {
      signedIn();
      stubDetail(company);
      renderAt(`/platform/companies/${COMPANY}`);
      await screen.findByRole('heading', { level: 1, name: 'Acme Builders' });
      expect(screen.queryByRole('button', { name: 'Download export' })).not.toBeInTheDocument();
    });

    // M18 T3 (audit-carry B3): the download and reset follow the shared rule the API applies, not a copy of it.
    it('offers the download exactly when the shared exportAllowed says so', async () => {
      const spy = vi.mocked(exportAllowed);
      try {
        spy.mockImplementation(() => false);
        signedIn();
        stubDetail(row({ status: 'CANCELLED', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: false }));
        const view = renderAt(`/platform/companies/${COMPANY}`);
        await screen.findByRole('heading', { name: 'Data export' });
        expect(spy).toHaveBeenCalledWith('CANCELLED');
        expect(screen.queryByRole('button', { name: 'Download export' })).not.toBeInTheDocument();
        view.unmount();
        spy.mockImplementation(() => true);
        stubDetail(row({ status: 'ACTIVE', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: false }));
        renderAt(`/platform/companies/${COMPANY}`);
        expect(await screen.findByRole('button', { name: 'Download export' })).toBeInTheDocument();
      } finally {
        spy.mockImplementation(sharedExport.actual!);
      }
    });

    it('sets the country (upper-cased) and clears it (M15, C18): PUT /platform/companies/:id/country', async () => {
      signedIn();
      const api = stubDetail(row({ country: 'KE' }), {
        [`/platform/companies/${COMPANY}/country`]: (init: RequestInit) => reply(200, row({ country: (JSON.parse(String(init.body)) as { country: string | null }).country })),
      });
      renderAt(`/platform/companies/${COMPANY}`);
      expect(await screen.findByText('KE')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Change the country' }));
      const input = screen.getByLabelText('Two-letter country code, for example KE');
      await userEvent.clear(input);
      await userEvent.type(input, 'eg');
      await userEvent.click(screen.getByRole('button', { name: 'Save country' }));
      await waitFor(() => expect(callsTo(api, '/country')).toHaveLength(1));
      const [put] = callsTo(api, '/country');
      expect((put![1] as RequestInit).method).toBe('PUT');
      expect(bodyOf(put)).toEqual({ country: 'EG' });
      expect(await screen.findByText('Country saved.')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Change the country' }));
      await userEvent.click(screen.getByRole('button', { name: 'Clear country' }));
      await waitFor(() => expect(callsTo(api, '/country')).toHaveLength(2));
      expect(bodyOf(callsTo(api, '/country')[1])).toEqual({ country: null });
    });

    it('a country that is not two letters is refused on the page, with no call', async () => {
      signedIn();
      const api = stubDetail(row({ country: null }));
      renderAt(`/platform/companies/${COMPANY}`);
      expect(await screen.findByText('Not set')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Change the country' }));
      expect(screen.queryByRole('button', { name: 'Clear country' })).not.toBeInTheDocument();
      await userEvent.type(screen.getByLabelText('Two-letter country code, for example KE'), 'K');
      await userEvent.click(screen.getByRole('button', { name: 'Save country' }));
      expect(callsTo(api, '/country')).toHaveLength(0);
    });

    describe('resolving an unapplied payment (M16, M15 ruling 36)', () => {
      const PAY = '33333333-3333-4333-8333-333333333333';
      const payment = (id: string, over: Record<string, unknown>) => ({
        id, invoiceId: INVOICE, amountKes: 14000, method: 'BANK_TRANSFER', provider: null, providerRef: `REF-${id.slice(0, 4)}`,
        paidAt: '2026-12-02T08:00:00.000Z', recordedById: null, platformAdminId: 'a', note: null,
        applied: false, unappliedReason: 'SHORT_PAYMENT', resolvedAt: null, resolvedNote: null, refundedKes: 0, ...over,
      });
      const withPayments = (extra: NonNullable<Parameters<typeof stubApi>[0]> = {}) =>
        stubApi({
          [`/platform/companies/${COMPANY}`]: reply(200, {
            ...detail(),
            payments: [
              payment('44444444-4444-4444-8444-444444444444', { applied: true, unappliedReason: null }),
              payment(PAY, {}),
              payment('55555555-5555-4555-8555-555555555555', { resolvedAt: '2026-12-03T08:00:00.000Z', resolvedNote: 'Refunded to Equity' }),
            ],
          }),
          ...extra,
        });

      it('offers Resolve only on an unresolved unapplied payment; asks for a note first; sends it and reloads', async () => {
        signedIn();
        const api = withPayments({ [`/platform/payments/${PAY}/resolve`]: reply(200, { paymentId: PAY, companyId: COMPANY, resolvedAt: '2026-12-04T08:00:00.000Z' }) });
        renderAt(`/platform/companies/${COMPANY}`);
        const payments = await screen.findByRole('region', { name: 'Payments' });
        expect(within(payments).getAllByRole('button', { name: 'Resolve' })).toHaveLength(1);
        expect(within(payments).getByText('Resolved 2026-12-03')).toBeInTheDocument();
        expect(within(payments).getByText('Refunded to Equity')).toBeInTheDocument();

        await userEvent.click(within(payments).getByRole('button', { name: 'Resolve' }));
        const dialog = await screen.findByRole('dialog', { name: 'Resolve this unapplied payment?' });
        await userEvent.click(within(dialog).getByRole('button', { name: 'Mark resolved' }));
        expect(within(dialog).getByLabelText('What was done (required)')).toHaveAttribute('aria-invalid', 'true');
        expect(callsTo(api, '/resolve')).toHaveLength(0);

        await userEvent.type(within(dialog).getByLabelText('What was done (required)'), 'Refunded by M-Pesa');
        await userEvent.click(within(dialog).getByRole('button', { name: 'Mark resolved' }));
        await waitFor(() => expect(callsTo(api, `/platform/payments/${PAY}/resolve`)).toHaveLength(1));
        expect(bodyOf(callsTo(api, '/resolve')[0])).toEqual({ note: 'Refunded by M-Pesa' });
        expect((callsTo(api, '/resolve')[0]![1] as RequestInit).method).toBe('POST');
        expect(await screen.findByText('Payment marked resolved.')).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await waitFor(() => expect(callsTo(api, `/platform/companies/${COMPANY}`)).toHaveLength(2));
      });

      it('shows the refusal in the dialog (409 PAYMENT_ALREADY_RESOLVED), in Arabic too', async () => {
        signedIn();
        await setLocale('ar');
        withPayments({ [`/platform/payments/${PAY}/resolve`]: reply(409, { requestId: 'r', code: 'PAYMENT_ALREADY_RESOLVED', details: { paymentId: PAY } }) });
        renderAt(`/platform/companies/${COMPANY}`);
        await userEvent.click(await screen.findByRole('button', { name: 'تسوية' }));
        const dialog = await screen.findByRole('dialog', { name: 'تسوية هذه الدفعة غير المطبّقة؟' });
        await userEvent.type(within(dialog).getByLabelText('ما الذي تم (مطلوب)'), 'تم الاسترداد');
        await userEvent.click(within(dialog).getByRole('button', { name: 'تأكيد التسوية' }));
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('تمت تسوية هذه الدفعة بالفعل. أعد تحميل صفحة الشركة لرؤيتها.');
      });
    });

    it('resets a used export only after a confirmation', async () => {
      signedIn();
      const used = row({ status: 'CANCELLED', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: true });
      const api = stubDetail(used, { [`/platform/companies/${COMPANY}/export/reset`]: reply(200, row({ status: 'CANCELLED' })) });
      renderAt(`/platform/companies/${COMPANY}`);
      await userEvent.click(await screen.findByRole('button', { name: 'Allow another export' }));
      expect(callsTo(api, '/export/reset')).toHaveLength(0);
      const dialog = await screen.findByRole('dialog');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Allow another export' }));
      await waitFor(() => expect(callsTo(api, '/export/reset')).toHaveLength(1));
      expect(await screen.findByText('The export can be provided again.')).toBeInTheDocument();
    });

    it('M17-f: a READ_ONLY company with a used export can be reset', async () => {
      signedIn();
      stubDetail(row({ status: 'READ_ONLY', exportRequestedAt: '2026-12-02T08:00:00.000Z', exportUsed: true }));
      renderAt(`/platform/companies/${COMPANY}`);
      expect(await screen.findByRole('button', { name: 'Allow another export' })).toBeInTheDocument();
    });

    it('offers no reset for an unused export or a company that is not lapsed', async () => {
      signedIn();
      stubDetail(row({ status: 'ACTIVE', exportUsed: true }));
      renderAt(`/platform/companies/${COMPANY}`);
      await screen.findByRole('heading', { name: 'Data export' });
      expect(screen.queryByRole('button', { name: 'Allow another export' })).not.toBeInTheDocument();
    });
  });

  it('keeps one live region above its routes, the same node across a navigation (R14), and named table regions', async () => {
    signedIn();
    stubApi({
      '/platform/companies': list(row()),
      '/platform/payment-events/unmatched': reply(200, unmatched),
      [`/platform/companies/${COMPANY}`]: reply(200, detail()),
    });
    renderAt('/platform');
    const link = await screen.findByRole('link', { name: 'Acme Builders' });
    const region = screen.getByTestId('live-announcer');
    // The list's scroll box is a focusable region, and the table is named.
    expect(screen.getByRole('region', { name: 'Table: Companies' })).toHaveAttribute('tabindex', '0');
    expect(await screen.findByRole('region', { name: 'Unmatched payment events' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Companies' })).toBeInTheDocument();
    await userEvent.click(link);
    await screen.findByRole('button', { name: 'Record a payment' });
    expect(screen.getByRole('region', { name: 'Table: Invoices' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('table', { name: 'Invoices' })).toBeInTheDocument();
    expect(screen.getAllByTestId('live-announcer')).toHaveLength(1);
    expect(screen.getByTestId('live-announcer')).toBe(region);
  });

  it('is mounted by App outside the tenant providers: no refresh, no /me', async () => {
    const api = stubApi();
    window.history.pushState({}, '', '/platform/login');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Platform sign-in' })).toBeInTheDocument();
    expect(api.mock.calls.filter(([url]) => /\/auth\/refresh|\/me/.test(String(url)))).toHaveLength(0);
    window.history.pushState({}, '', '/');
  });
});
