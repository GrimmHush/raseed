import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { vi } from 'vitest';
import type { PaddleBilling, PaddlePayment, PaddlePreview } from '@raseed/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { Billing } from '../routes/Billing';
import { callsTo, reply, stubApi } from './stubApi';
import { meReply, sessionAs, sub } from './subscriptionFixtures';

export const P1 = '11111111-1111-4111-8111-111111111111';
export const PAYMENT = '44444444-4444-4444-8444-444444444444';

const plan = (id: string, usd: number, maxProjects: number | null) => ({
  id, monthlyPriceKes: usd * 100, annualPriceKes: usd * 1000, maxProjects, seatsPerProject: 3, extraSeatPriceKes: 1500, extraProjectPriceKes: 4000,
  monthlyPriceUsd: usd, annualPriceUsd: usd * 10, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40,
});
export const PLANS = [plan('BASIC', 75, 2), plan('PROFESSIONAL', 140, 10), plan('ENTERPRISE', 230, null)];

export const ACTIVE = sub({ planId: 'PROFESSIONAL' });
export const TRIAL = sub({ planId: 'PROFESSIONAL', status: 'TRIALING', daysLeft: 5, trialEndsAt: '2026-12-13T00:00:00.000Z', periodEndsAt: null });

type Card = NonNullable<PaddleBilling['subscription']>;
export const card = (over: Partial<Card> = {}): Card => ({ status: 'active', nextBilledAt: '2026-12-30T09:00:00.000Z', cancelsAt: null, ...over });
export const payment = (over: Partial<PaddlePayment> = {}): PaddlePayment => ({
  id: PAYMENT, invoiceNumber: '123-10001', origin: 'api', currency: 'USD', netMinor: 14000, taxMinor: 2240, totalMinor: 16240,
  paidAt: '2026-12-01T09:00:00.000Z', adjustments: [], ...over,
});
export const previewOf = (over: Partial<PaddlePreview> = {}): PaddlePreview => ({
  currency: 'USD', netMinor: 4505, taxMinor: 721, totalMinor: 5226, atMinimum: false, nextTotalMinor: 26680, nextBilledAt: '2026-12-30T09:00:00.000Z', ...over,
});

/** The preview of a change that waits for the next payment. */
export const laterOf = (over: Partial<PaddlePreview> = {}) => previewOf({ netMinor: 0, taxMinor: 0, totalMinor: 0, atRenewal: true, ...over });
/** Answers as the server does: only what is asked to start now is charged now (D-229). */
export const previews = (init: RequestInit) => reply(200, String(init.body).includes('"when":"NOW"') ? previewOf() : laterOf());

export const summaryOf = (subscription: Record<string, unknown>, paddle: PaddleBilling, over: Record<string, unknown> = {}) => ({
  subscription: { ...subscription, cancelledAt: null, cancelsAt: null, exportRequestedAt: null, exportUsed: false, extraProjects: 0, ...over },
  plan: PLANS.find((p) => p.id === subscription.planId),
  usage: { projects: { used: 2, max: 10 }, seats: [{ projectId: P1, name: 'Westlands Tower', used: 3, total: 3, extraSeats: 0 }] },
  openInvoices: [],
  paymentMethods: ['CARD'],
  paddle,
});

function Address() {
  const { pathname, search } = useLocation();
  return <p data-testid="address">{`${pathname}${search}`}</p>;
}

/** Opens the billing page of a company whose payments Paddle takes. */
export function openPaddleBilling(
  subscription: Record<string, unknown>,
  paddle: PaddleBilling,
  { handlers = {}, over = {}, invoices = [], entry = '/settings/billing' }: {
    handlers?: Parameters<typeof stubApi>[0]; over?: Record<string, unknown>; invoices?: unknown[]; entry?: string;
  } = {},
) {
  const mock = stubApi({
    '/auth/refresh': sessionAs('MANAGEMENT'),
    '/me': meReply(subscription),
    '/billing/plans': reply(200, { plans: PLANS }),
    '/billing/summary': reply(200, summaryOf(subscription, paddle, over)),
    '/billing/invoices': reply(200, { invoices, nextCursor: null }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <SubscriptionProvider>
        <MemoryRouter initialEntries={[entry]}>
          <Routes><Route path="/settings/billing" element={<><Billing /><Address /></>} /></Routes>
        </MemoryRouter>
      </SubscriptionProvider>
    </AuthProvider>,
  );
  return mock;
}

export const postsTo = (mock: ReturnType<typeof stubApi>, path: string) => callsTo(mock, path).filter(([, init]) => init?.method === 'POST');

/** Records where the page sends the browser: jsdom cannot navigate. */
export function stubAssign() {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  return assign;
}
