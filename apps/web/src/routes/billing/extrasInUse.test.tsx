import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import enBilling from '../../locales/en/billing.json';
import { bodyOf, callsTo, reply } from '../../test/stubApi';
import { ACTIVE, P1, TRIAL, card, openPaddleBilling, postsTo, previews, summaryOf } from '../../test/paddleBillingFixtures';
import { READ_ONLY } from '../../test/subscriptionFixtures';

const NO_CARD = { subscription: null, payments: [] };
const LIVE = { subscription: card(), payments: [] };
const SEATS = '/billing/extra-seats';
const PREVIEW = '/billing/paddle/change/preview';
const LAPSED = { ...READ_ONLY, planId: 'PROFESSIONAL' };
const button = (name: string) => screen.findByRole('button', { name });
const puts = (mock: ReturnType<typeof openPaddleBilling>, path: string) => callsTo(mock, path).filter(([, init]) => init?.method === 'PUT').map(bodyOf);

/** Professional (3 seats a project, 10 projects) with these extras and this much of them used. */
function open(state: Record<string, unknown>, paddle: typeof NO_CARD | typeof LIVE, { extraSeats = 0, used = 1, extraProjects = 0, projects = 2 }) {
  const summary = summaryOf(state, paddle, { extraProjects });
  const usage = { projects: { used: projects, max: 10 + extraProjects }, seats: [{ projectId: P1, name: 'Palm Tower', used, total: 3 + extraSeats, extraSeats }] };
  return openPaddleBilling(state, paddle, { handlers: {
    '/billing/summary': reply(200, { ...summary, usage }), [SEATS]: reply(200, {}), '/billing/extra-projects': reply(200, {}), [PREVIEW]: previews,
  } });
}
async function answer(label: string, value: string, submit: string) {
  const u = userEvent.setup();
  const field = await screen.findByLabelText(label);
  await u.clear(field);
  await u.type(field, value);
  await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: submit }));
}

beforeEach(async () => {
  localStorage.clear();
  await initI18n();
  await setLocale('en');
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('extra seats in the trial (D-233)', () => {
  it('are set for a project, free, with the later price', async () => {
    const mock = open(TRIAL, NO_CARD, {});
    await userEvent.setup().click(await button('Set extra seats for Palm Tower'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Free during the trial, then $15 a month for each extra seat.');
    await answer('Number of extra seats', '2', 'Save');
    await waitFor(() => expect(puts(mock, SEATS)).toEqual([{ projectId: P1, extraSeats: 2 }]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('each plan shows its whole price before the company subscribes, and nothing extra when there is nothing extra', async () => {
    open(TRIAL, NO_CARD, { extraSeats: 2, extraProjects: 1 });
    const total = await screen.findByTestId('subscribe-total-PROFESSIONAL');
    expect(total).toHaveTextContent('With your extras: $210 per month');
    expect(total).toHaveTextContent('Extra seats: 2 × $15');
    expect(screen.getByTestId('subscribe-total-BASIC')).toHaveTextContent('$145 per month');
    await userEvent.setup().click(screen.getByRole('radio', { name: /Annual/ }));
    expect(screen.getByTestId('subscribe-total-PROFESSIONAL')).toHaveTextContent('With your extras: $2,240 per year');
  });

  it('without extras no second price is shown', async () => {
    open(TRIAL, NO_CARD, {});
    await button('Subscribe to Professional');
    expect(screen.queryByTestId(/^subscribe-total/)).not.toBeInTheDocument();
  });

  it('fewer than are used is explained, with a way to that project, and asks the server for nothing', async () => {
    const mock = open(TRIAL, NO_CARD, { extraSeats: 1, used: 4 });
    await userEvent.setup().click(await button('Set extra seats for Palm Tower'));
    await answer('Number of extra seats', '0', 'Save');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('All 4 seats in Palm Tower are in use.');
    expect(alert).toHaveTextContent(enBilling.inUse.seatsHow);
    expect(within(alert).getByRole('link', { name: 'Open Users' })).toHaveAttribute('href', `/settings/users?project=${P1}`);
    expect(puts(mock, SEATS)).toHaveLength(0);
  });

  it('projects too', async () => {
    const mock = open(TRIAL, NO_CARD, { extraProjects: 2, projects: 11 });
    await userEvent.setup().click(await button('Set extra projects'));
    await answer('Number of extra projects', '0', 'Save');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('11 of your 12 projects are active, so you can remove up to 1.');
    expect(within(alert).getByRole('link', { name: 'Open Projects' })).toHaveAttribute('href', '/settings/projects');
    await answer('Number of extra projects', '1', 'Save');
    await waitFor(() => expect(puts(mock, '/billing/extra-projects')).toEqual([{ extraProjects: 1 }]));
  });
});

describe('after the trial, before paying', () => {
  it('extra seats can be removed at once, and none added', async () => {
    const mock = open(LAPSED, NO_CARD, { extraSeats: 2 });
    await waitFor(async () => expect(await button('Add seats to Palm Tower')).toBeDisabled());
    await userEvent.setup().click(await button('Fewer extra seats for Palm Tower'));
    expect(screen.getByRole('dialog')).toHaveTextContent(enBilling.usage.beforePayingNote);
    await answer('Extra seats to keep', '0', 'Continue');
    await waitFor(() => expect(puts(mock, SEATS)).toEqual([{ projectId: P1, extraSeats: 0 }]));
  });
});

describe('a paying company', () => {
  it('while a payment is overdue: fewer applies at once, counted from today, and says the overdue one stays', async () => {
    const mock = open(ACTIVE, { subscription: card({ status: 'past_due' }), payments: [] }, { extraSeats: 2 });
    await userEvent.setup().click(await button('Fewer extra seats for Palm Tower'));
    expect(screen.getByRole('dialog')).toHaveTextContent(enBilling.usage.overdueNote);
    await answer('Extra seats to keep', '1', 'Continue');
    await waitFor(() => expect(puts(mock, SEATS)).toEqual([{ projectId: P1, extraSeats: 1 }]));
  });

  it('everything in use: the buttons are off, with the reason and a way to free some', async () => {
    open(ACTIVE, LIVE, { extraSeats: 1, used: 4, extraProjects: 1, projects: 11 });
    const seats = await button('Fewer extra seats for Palm Tower');
    expect(seats).toBeDisabled();
    expect(seats).toHaveAccessibleDescription(/All 4 seats are in use/);
    const projects = await button('Fewer extra projects');
    expect(projects).toBeDisabled();
    expect(projects).toHaveAccessibleDescription(/Your 11 projects are all active/);
    expect(screen.getByRole('link', { name: 'Open Users' })).toHaveAttribute('href', `/settings/users?project=${P1}`);
    expect(screen.getByRole('link', { name: 'Open Projects' })).toBeInTheDocument();
  });

  it('some in use: says how many can go, and asks for the change once it fits', async () => {
    const mock = open(ACTIVE, LIVE, { extraSeats: 3, used: 4 });
    await userEvent.setup().click(await button('Fewer extra seats for Palm Tower'));
    await answer('Extra seats to keep', '0', 'Continue');
    expect(await screen.findByRole('alert')).toHaveTextContent('4 of the 6 seats in Palm Tower are in use, so you can remove up to 2.');
    expect(postsTo(mock, PREVIEW)).toHaveLength(0);
    await answer('Extra seats to keep', '1', 'Continue');
    await waitFor(() => expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([{ kind: 'FEWER_SEATS', projectId: P1, qty: 2 }]));
  });
});
