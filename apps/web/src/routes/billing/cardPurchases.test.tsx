import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import enBilling from '../../locales/en/billing.json';
import { bodyOf, callsTo, reply } from '../../test/stubApi';
import { ACTIVE, P1, card, openPaddleBilling, postsTo, previewOf, summaryOf } from '../../test/paddleBillingFixtures';

const PREVIEW = '/billing/paddle/change/preview';
const CHANGE = '/billing/paddle/change';
const LIVE = { subscription: card(), payments: [] };
const button = (name: string) => screen.findByRole('button', { name });
type Handlers = NonNullable<Parameters<typeof openPaddleBilling>[2]>['handlers'];

const open = (handlers: Handlers = {}, over: Record<string, unknown> = {}) =>
  openPaddleBilling(ACTIVE, LIVE, { over, handlers: { [PREVIEW]: reply(200, previewOf()), [CHANGE]: reply(200, { changed: true }), ...handlers } });

/** Asks for the Enterprise upgrade and confirms its charge. */
async function upgrade() {
  const u = userEvent.setup();
  await u.click(await button('Change plan'));
  await u.click(await button('Upgrade to Enterprise'));
  await u.click(await button('Confirm and pay'));
}

beforeEach(async () => {
  localStorage.clear();
  await initI18n();
  await setLocale('en');
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('buying on a card subscription', () => {
  it('an upgrade shows the charge first, charges on confirm, then reads the summary and /me again', async () => {
    let bought = false;
    const mock = open({
      '/billing/summary': () => reply(200, summaryOf({ ...ACTIVE, planId: bought ? 'ENTERPRISE' : 'PROFESSIONAL' }, LIVE)),
      [CHANGE]: () => { bought = true; return reply(200, { changed: true }); },
    });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
  await u.click(await button('Upgrade to Enterprise'));
    const today = await screen.findByTestId('charge-today');
    expect([...today.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['$45.05', '$7.21', '$52.26']);
    expect(screen.getByTestId('charge-next')).toHaveTextContent('Next regular payment: $266.80, tax included, on 2026-12-30.');
    expect(screen.getByRole('dialog', { name: 'Upgrade to Enterprise' })).toContainElement(today);
    expect(postsTo(mock, CHANGE)).toHaveLength(0);
    const meBefore = callsTo(mock, '/me').length;

    await u.click(screen.getByRole('button', { name: 'Confirm and pay' }));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.donePaid);
    await waitFor(() => expect(screen.getByTestId('billing-plan')).toHaveTextContent('Enterprise'));
    await waitFor(() => expect(callsTo(mock, '/me').length).toBeGreaterThan(meBefore));
    const change = { kind: 'PLAN', planId: 'ENTERPRISE' };
    expect([PREVIEW, CHANGE].map((path) => bodyOf(postsTo(mock, path)[0]))).toEqual([change, { ...change, nextBilledAt: previewOf().nextBilledAt }]);
    expect(screen.queryByTestId('charge-today')).not.toBeInTheDocument();
  });

  it('the smallest charge explains itself before it is confirmed', async () => {
    open({ [PREVIEW]: reply(200, previewOf({ netMinor: 70, taxMinor: 11, totalMinor: 81, atMinimum: true })) });
    const u = userEvent.setup();
    await u.click(await button('Add projects'));
    await u.click(await button('Continue'));
    expect(await screen.findByText(enBilling.change.minimum)).toBeInTheDocument();
    expect(screen.getByTestId('charge-today')).toHaveTextContent('$0.81');
  });

  it('Cancel on the confirmation charges nothing', async () => {
    const mock = open();
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
  await u.click(await button('Upgrade to Enterprise'));
    await u.click(await button('Cancel'));
    expect(screen.queryByTestId('charge-today')).not.toBeInTheDocument();
    expect(postsTo(mock, CHANGE)).toHaveLength(0);
  });

  it('extra seats and extra projects go through the same preview', async () => {
    const mock = open();
    const u = userEvent.setup();
    await u.click(await button('Add seats to Westlands Tower'));
    const seats = await screen.findByLabelText('Extra seats to buy');
    await u.clear(seats);
    await u.click(await button('Continue'));
    expect(screen.getByText(/Enter a whole number from 1 to/)).toBeInTheDocument();
    await u.type(seats, '٢');
    await u.click(await button('Continue'));
    expect(await screen.findByRole('dialog', { name: 'Buy 2 extra seats for Westlands Tower' })).toBeInTheDocument();
    await u.click(await button('Cancel'));
    await u.click(await button('Add projects'));
    await u.click(await button('Continue'));
    expect(await screen.findByRole('dialog', { name: 'Buy 1 extra project' })).toBeInTheDocument();
    expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([{ kind: 'EXTRA_SEATS', projectId: P1, qty: 2 }, { kind: 'EXTRA_PROJECTS', qty: 1 }]);
  });

  it('on an annual plan an add-on names its price for 12 months', async () => {
    openPaddleBilling({ ...ACTIVE, interval: 'ANNUAL' }, LIVE);
    await userEvent.setup().click(await button('Add seats to Westlands Tower'));
    expect(await screen.findByRole('dialog')).toHaveTextContent('An extra seat costs $15 per month. On your annual plan it is billed for 12 months: $180 per year.');
  });

  it.each([
    ['a refused card', reply(422, { code: 'PAYMENT_REQUEST_DECLINED' }), enBilling.failure.changeDeclined],
    ['no answer from Paddle', reply(503, { code: 'PAYMENT_PROVIDER_UNAVAILABLE' }), enBilling.failure.changeUnknown],
    ['a server failure', reply(500, { code: 'INTERNAL' }), enBilling.failure.changeUnknown],
    ['a lost card subscription', reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { reason: 'CARD_PAYMENT_DUE' } }), enBilling.unavailable.CARD_PAYMENT_DUE],
  ])('%s: says so, and takes the pay button away', async (_name, answer, text) => {
    open({ [CHANGE]: answer });
    await upgrade();
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm and pay' })).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('a summary that cannot be read after the charge still says the charge was made', async () => {
    let charged = false;
    open({
      '/billing/summary': () => (charged ? reply(500, { code: 'INTERNAL' }) : reply(200, summaryOf(ACTIVE, LIVE))),
      [CHANGE]: () => { charged = true; return reply(200, { changed: true }); },
    });
    await upgrade();
    expect(await button('Retry')).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent(enBilling.change.donePaid);
  });

  it.each(['CHANGE_IN_PROGRESS', 'RENEWAL_DUE', 'PREVIEW_OUTDATED', 'CANCEL_SCHEDULED', 'NO_CARD_SUBSCRIPTION', 'USE_DOWNGRADE', 'EXTRA_PROJECTS_MAX'] as const)('a preview refused %s reads its own copy', async (reason) => {
    open({ [PREVIEW]: reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { reason } }) });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Upgrade to Enterprise'));
    expect(await screen.findByText(enBilling.unavailable[reason])).toBeInTheDocument();
  });
});

describe('using less', () => {
  it('a downgrade is confirmed first, with no charge', async () => {
    const mock = open({ '/billing/plan': reply(200, summaryOf({ ...ACTIVE, planId: 'BASIC' }, LIVE)) });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Downgrade to Basic'));
    expect(await screen.findByText(enBilling.change.downgradeBody)).toBeInTheDocument();
    expect(postsTo(mock, '/billing/plan')).toHaveLength(0);
    await u.click(screen.getByRole('button', { name: 'Confirm downgrade' }));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.doneDowngrade);
    expect(bodyOf(postsTo(mock, '/billing/plan')[0])).toEqual({ planId: 'BASIC' });
    expect(postsTo(mock, CHANGE)).toHaveLength(0);
  });

  it('a downgrade that does not fit lists what to free', async () => {
    open({ '/billing/plan': reply(409, { code: 'PLAN_DOWNGRADE_BLOCKED', details: { activeProjects: 3, maxProjects: 2, projects: [{ id: P1, name: 'Westlands Tower' }] } }) });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Downgrade to Basic'));
    await u.click(await button('Confirm downgrade'));
    expect(within(await screen.findByTestId('downgrade-blocked')).getByText('Westlands Tower')).toBeInTheDocument();
  });

  it('extra projects are lowered through PUT', async () => {
    const mock = open({ '/billing/extra-projects': reply(200, { extraProjects: 1 }) }, { extraProjects: 3 });
    const u = userEvent.setup();
    await u.click(await button('Fewer extra projects'));
    const input = await screen.findByLabelText('Number of extra projects');
    expect(screen.getByText(enBilling.change.lowerNote)).toBeInTheDocument();
    await u.clear(input);
    await u.type(input, '1');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(callsTo(mock, '/billing/extra-projects')).toHaveLength(1));
    expect(bodyOf(callsTo(mock, '/billing/extra-projects')[0])).toEqual({ extraProjects: 1 });
  });
});
