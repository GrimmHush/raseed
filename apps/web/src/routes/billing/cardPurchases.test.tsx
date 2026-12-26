import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../../i18n';
import enBilling from '../../locales/en/billing.json';
import { bodyOf, callsTo, reply } from '../../test/stubApi';
import { ACTIVE, P1, PLANS, card, openPaddleBilling, postsTo, previewOf, previews, summaryOf } from '../../test/paddleBillingFixtures';

const PREVIEW = '/billing/paddle/change/preview';
const CHANGE = '/billing/paddle/change';
const LIVE = { subscription: card(), payments: [] };
const button = (name: string) => screen.findByRole('button', { name });
type Handlers = NonNullable<Parameters<typeof openPaddleBilling>[2]>['handlers'];

const open = (handlers: Handlers = {}, over: Record<string, unknown> = {}) =>
  openPaddleBilling(ACTIVE, LIVE, { over, handlers: { [PREVIEW]: previews, [CHANGE]: reply(200, { changed: true }), ...handlers } });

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
    const change = { kind: 'PLAN', planId: 'ENTERPRISE', interval: 'MONTHLY' };
    expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([{ ...change, when: 'NOW' }, { ...change, when: 'RENEWAL' }]);
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([{ ...change, when: 'NOW', nextBilledAt: previewOf().nextBilledAt }]);
    expect(screen.queryByTestId('charge-today')).not.toBeInTheDocument();
  });

  it('the same upgrade can wait for the next payment, and then nothing is charged today (D-229)', async () => {
    const mock = open();
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Upgrade to Enterprise'));
    const when = within(await screen.findByRole('group', { name: 'When should it start?' }));
    expect(when.getByRole('radio', { name: /^Start now/ })).toBeChecked();
    expect(when.getByRole('radio', { name: /^Start now/ })).toHaveAccessibleName('Start now You pay $52.26 today, tax included.');
    await u.click(when.getByRole('radio', { name: 'Start on 2026-12-30 You pay nothing today.' }));
    expect(screen.queryByTestId('charge-today')).not.toBeInTheDocument();
    expect(screen.getByTestId('charge-next')).toHaveTextContent('On 2026-12-30 your card is charged $266.80, tax included.');
    await u.click(await button('Confirm change'));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.doneAtRenewal);
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([{ kind: 'PLAN', planId: 'ENTERPRISE', interval: 'MONTHLY', when: 'RENEWAL', nextBilledAt: previewOf().nextBilledAt }]);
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
    expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([
      { kind: 'EXTRA_SEATS', projectId: P1, qty: 2, when: 'NOW' }, { kind: 'EXTRA_SEATS', projectId: P1, qty: 2, when: 'RENEWAL' },
      { kind: 'EXTRA_PROJECTS', qty: 1, when: 'NOW' }, { kind: 'EXTRA_PROJECTS', qty: 1, when: 'RENEWAL' },
    ]);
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

  it.each(['CHANGE_IN_PROGRESS', 'RENEWAL_DUE', 'PREVIEW_OUTDATED', 'CANCEL_SCHEDULED', 'NO_CARD_SUBSCRIPTION', 'NO_CHANGE', 'EXTRA_PROJECTS_MAX'] as const)('a preview refused %s reads its own copy', async (reason) => {
    open({ [PREVIEW]: reply(409, { code: 'BILLING_ACTION_UNAVAILABLE', details: { reason } }) });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Upgrade to Enterprise'));
    expect(await screen.findByText(enBilling.unavailable[reason])).toBeInTheDocument();
  });
});

describe('using less (D-229)', () => {
  it('a smaller plan waits for the next payment: nothing is charged, and what is due then is shown', async () => {
    const mock = open();
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Downgrade to Basic'));
    expect(await screen.findByText(enBilling.change.nothingNow)).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^Start/ })).not.toBeInTheDocument();
    expect(postsTo(mock, CHANGE)).toHaveLength(0);
    await u.click(await button('Confirm change'));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.doneAtRenewal);
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([{ kind: 'PLAN', planId: 'BASIC', interval: 'MONTHLY', nextBilledAt: previewOf().nextBilledAt }]);
    expect(callsTo(mock, '/billing/plan')).toHaveLength(0);
  });

  it('a smaller plan that does not fit lists what to free', async () => {
    open({ [PREVIEW]: reply(409, { code: 'PLAN_DOWNGRADE_BLOCKED', details: { activeProjects: 3, maxProjects: 2, projects: [{ id: P1, name: 'Westlands Tower' }] } }) });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Downgrade to Basic'));
    expect(within(await screen.findByTestId('downgrade-blocked')).getByText('Westlands Tower')).toBeInTheDocument();
  });

  it('fewer extra projects: asks how many to keep, and sends how many go', async () => {
    const mock = open({}, { extraProjects: 3 });
    const u = userEvent.setup();
    await u.click(await button('Fewer extra projects'));
    const keep = await screen.findByLabelText('Extra projects to keep');
    expect(keep).toHaveValue('2');
    expect(screen.getByText(enBilling.usage.fewerNote)).toBeInTheDocument();
    await u.clear(keep);
    await u.type(keep, '1');
    await u.click(await button('Continue'));
    await u.click(await button('Confirm change'));
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([{ kind: 'FEWER_PROJECTS', qty: 2, nextBilledAt: previewOf().nextBilledAt }]);
  });

  it('fewer seats: offered only where there are extra ones, and never more than those', async () => {
    const seat = { projectId: P1, name: 'Westlands Tower', used: 3, total: 5, extraSeats: 2 };
    const summary = summaryOf(ACTIVE, LIVE);
    const other = { ...seat, projectId: '22222222-2222-4222-8222-222222222222', name: 'Karen Villas', total: 3, extraSeats: 0 };
    const mock = open({ '/billing/summary': reply(200, { ...summary, usage: { ...summary.usage, seats: [seat, other] } }) });
    const u = userEvent.setup();
    await u.click(await button('Fewer extra seats for Westlands Tower'));
    expect(screen.queryByRole('button', { name: 'Fewer extra seats for Karen Villas' })).not.toBeInTheDocument();
    const keep = await screen.findByLabelText('Extra seats to keep');
    await u.clear(keep);
    await u.type(keep, '2');
    await u.click(await button('Continue'));
    expect(postsTo(mock, PREVIEW)).toHaveLength(0);
    await u.clear(keep);
    await u.type(keep, '0');
    await u.click(await button('Continue'));
    await u.click(await button('Confirm change'));
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([{ kind: 'FEWER_SEATS', projectId: P1, qty: 2, nextBilledAt: previewOf().nextBilledAt }]);
  });
});

describe('extras when the plan changes (D-231)', () => {
  /** On Basic (2 projects) with extra projects; Professional has 10, Enterprise no limit. */
  const onBasic = (extraProjects: number, limits: Partial<Record<string, number>> = {}, live: Parameters<typeof card>[0] = {}) => {
    const plans = PLANS.map((p) => ({ ...p, maxProjects: limits[p.id] ?? p.maxProjects }));
    const basic = { ...ACTIVE, planId: 'BASIC' };
    const summary = summaryOf(basic, { subscription: card(live), payments: [] }, { extraProjects });
    const seats = [{ projectId: P1, name: 'Westlands Tower', used: 3, total: 5, extraSeats: 2 }];
    return openPaddleBilling(basic, LIVE, {
      handlers: { '/billing/plans': reply(200, { plans }), '/billing/summary': reply(200, { ...summary, plan: plans[0], usage: { ...summary.usage, seats } }), [PREVIEW]: previews, [CHANGE]: reply(200, { changed: true }) },
    });
  };
  const upgradeTo = async (plan: string) => {
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button(`Upgrade to ${plan}`));
    return { u, extras: within(await screen.findByTestId('plan-extras')) };
  };
  const parts = (extras: Pick<typeof screen, 'getAllByRole'>) => extras.getAllByRole('listitem').map((li) => li.textContent);

  it('extra projects the larger plan includes are let go; the seats stay', async () => {
    const mock = onBasic(2);
    const { u, extras } = await upgradeTo('Professional');
    expect(screen.getByTestId('plan-extras')).toHaveTextContent('Professional includes 10 projects, so you no longer need your extra projects (2). They end with your next payment.');
    expect(parts(extras)).toEqual(['Professional: $140', 'Extra seats: 2 × $15']);
    await u.click(await button('Confirm and pay'));
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([{ kind: 'PLAN', planId: 'PROFESSIONAL', interval: 'MONTHLY', extraProjects: 0, when: 'NOW', nextBilledAt: previewOf().nextBilledAt }]);
  });

  it('they can be kept, with what that costs', async () => {
    const mock = onBasic(2);
    const { u, extras } = await upgradeTo('Professional');
    await u.click(extras.getByRole('checkbox', { name: 'Keep them anyway, for $80 per month' }));
    expect(parts(extras)).toEqual(['Professional: $140', 'Extra seats: 2 × $15', 'Extra projects: 2 × $40']);
    await u.click(await button('Confirm and pay'));
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([expect.objectContaining({ planId: 'PROFESSIONAL', extraProjects: 2, when: 'NOW' })]);
  });

  it('only those it includes: never fewer projects than before', async () => {
    onBasic(4, { PROFESSIONAL: 4 });
    const { extras } = await upgradeTo('Professional');
    expect(screen.getByTestId('plan-extras')).toHaveTextContent('so you need fewer extra projects: 2 instead of 4');
    expect(parts(extras)).toContain('Extra projects: 2 × $40');
  });

  it('a plan with no limit needs none', async () => {
    onBasic(1);
    await upgradeTo('Enterprise');
    expect(screen.getByTestId('plan-extras')).toHaveTextContent('Enterprise has no project limit');
  });

  it('a smaller plan keeps them all, and says so', async () => {
    const mock = open({}, { extraProjects: 1 });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Downgrade to Basic'));
    const extras = within(await screen.findByTestId('plan-extras'));
    expect(parts(extras)).toEqual(['Basic: $75', 'Extra projects: 1 × $40']);
    expect(extras.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([{ kind: 'PLAN', planId: 'BASIC', interval: 'MONTHLY' }]);
  });

  it('turning back from a larger plan that waits brings the extra projects back', async () => {
    const mock = onBasic(2, {}, { next: { planId: 'PROFESSIONAL', interval: 'MONTHLY', extraProjects: 0, extraSeats: 2, seats: [] } });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Keep Basic'));
    await waitFor(() => expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([{ kind: 'PLAN', planId: 'BASIC', interval: 'MONTHLY', extraProjects: 2 }]));
  });

  type Next = NonNullable<NonNullable<Parameters<typeof card>[0]>['next']>;
  /** Basic 1 project, Professional 3, Enterprise 5, as sold. What is asked for when `press` is chosen while `next` waits. */
  const asked = async (planId: 'BASIC' | 'PROFESSIONAL', today: number, next: Partial<Next>, press: string, annual = false) => {
    const limits: Record<string, number> = { BASIC: 1, PROFESSIONAL: 3, ENTERPRISE: 5 };
    const plans = PLANS.map((p) => ({ ...p, maxProjects: limits[p.id]! }));
    const sub = { ...ACTIVE, planId };
    const live = { subscription: card({ next: { planId, interval: 'MONTHLY', extraProjects: today, extraSeats: 0, seats: [], ...next } }), payments: [] };
    const mock = openPaddleBilling(sub, live, { over: { extraProjects: today }, handlers: { '/billing/plans': reply(200, { plans }), [PREVIEW]: previews } });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    if (annual) await u.click(screen.getByRole('radio', { name: 'Annual' }));
    await u.click(await button(press));
    await waitFor(() => expect(postsTo(mock, PREVIEW).length).toBeGreaterThan(0));
    // Left out: the number that waits stays as it is.
    return (bodyOf(postsTo(mock, PREVIEW)[0]) as { extraProjects?: number }).extraProjects ?? next.extraProjects ?? today;
  };

  it.each([
    ['a smaller plan after an upgrade that let them go: all are back, as before the upgrade', 'PROFESSIONAL', 2, { extraProjects: 0 }, 'Downgrade to Basic', false, 2],
    ['the other billing period keeps projects added for the next payment', 'BASIC', 2, { planId: 'PROFESSIONAL', extraProjects: 5 }, 'Switch to Professional, billed annually', true, 5],
    ['the other billing period of a second upgrade', 'PROFESSIONAL', 5, { planId: 'ENTERPRISE', extraProjects: 1 }, 'Switch to Enterprise, billed annually', true, 1],
    ['a second upgrade while the first lets some go', 'PROFESSIONAL', 5, { extraProjects: 3 }, 'Upgrade to Enterprise', false, 1],
    ['turning back from a smaller plan keeps what it had', 'PROFESSIONAL', 3, { planId: 'BASIC' }, 'Keep Professional', false, 3],
    ['turning back from a smaller plan keeps a lower number asked for before', 'PROFESSIONAL', 3, { planId: 'BASIC', extraProjects: 1 }, 'Keep Professional', false, 1],
    ['a larger plan while a smaller one waits', 'PROFESSIONAL', 3, { planId: 'BASIC' }, 'Upgrade to Enterprise', false, 1],
  ] as const)('%s', async (_name, planId, today, next, press, annual, expected) => {
    expect(await asked(planId, today, next, press, annual)).toBe(expected);
  });

  it('without extras nothing is said', async () => {
    open();
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Upgrade to Enterprise'));
    await screen.findByTestId('charge-today');
    expect(screen.queryByTestId('plan-extras')).not.toBeInTheDocument();
  });
});

describe('a change that waits, with no clear answer', () => {
  it.each([['Paddle did not answer', reply(503, { code: 'PAYMENT_PROVIDER_UNAVAILABLE' })], ['a server failure', reply(500, { code: 'INTERNAL' })]])('%s: says to check first, and reads the summary again', async (_name, answer) => {
    const mock = open({ [CHANGE]: answer });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Downgrade to Basic'));
    await button('Confirm change');
    const before = callsTo(mock, '/billing/summary').length;
    await u.click(await button('Confirm change'));
    expect(await screen.findByText(enBilling.failure.laterUnknown)).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await waitFor(() => expect(callsTo(mock, '/billing/summary').length).toBeGreaterThan(before));
  });
});

describe('what waits for the next payment (D-229)', () => {
  const next = { planId: 'BASIC' as const, interval: 'MONTHLY' as const, extraProjects: 1, extraSeats: 2, seats: [{ projectId: P1, name: 'Westlands Tower', extraSeats: 2 }] };
  const waiting = (over: Parameters<typeof card>[0] = {}, subscription: Record<string, unknown> = {}) =>
    openPaddleBilling(ACTIVE, { subscription: card({ next, ...over }), payments: [] }, { over: { extraProjects: 3, ...subscription }, handlers: { [PREVIEW]: previews, [CHANGE]: reply(200, { changed: true }) } });

  it('is listed with its day and its price, and can be taken back', async () => {
    const mock = waiting();
    const shown = await screen.findByTestId('next-changes');
    expect(shown).toHaveTextContent('From 2026-12-30:');
    expect(within(shown).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Your plan is Basic', 'Extra projects: 1', 'Extra seats for Westlands Tower: 2']);
    expect(shown).toHaveTextContent('$145 per month');
    await userEvent.setup().click(within(shown).getByRole('button', { name: 'Undo these changes' }));
    expect(await screen.findByRole('status')).toHaveTextContent(enBilling.change.doneKept);
    expect(postsTo(mock, CHANGE).map(bodyOf)).toEqual([{ kind: 'KEEP' }]);
  });

  it('the plans say which one starts then, and the current one can be kept', async () => {
    const mock = waiting();
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    expect(within(screen.getByTestId('plan-BASIC')).getByTestId('plan-starts')).toHaveTextContent('Starts on 2026-12-30');
    expect(screen.queryByRole('button', { name: 'Downgrade to Basic' })).not.toBeInTheDocument();
    await u.click(await button('Keep Professional'));
    await waitFor(() => expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([{ kind: 'PLAN', planId: 'PROFESSIONAL', interval: 'MONTHLY' }]));
  });

  it('a larger plan that waits can still start now', async () => {
    const mock = waiting({ next: { ...next, planId: 'ENTERPRISE' } });
    const u = userEvent.setup();
    await u.click(await button('Change plan'));
    await u.click(await button('Start Enterprise now'));
    expect(await screen.findByTestId('charge-today')).toHaveTextContent('$52.26');
    expect(postsTo(mock, PREVIEW).map(bodyOf)).toEqual([{ kind: 'PLAN', planId: 'ENTERPRISE', interval: 'MONTHLY', when: 'NOW' }]);
  });

  it('fewer is counted from what the next payment is for', async () => {
    waiting();
    await userEvent.setup().click(await button('Fewer extra projects'));
    expect(await screen.findByLabelText('Extra projects to keep')).toHaveValue('0');
  });

  it('while a payment is failing it is still shown, with nothing to press', async () => {
    waiting({ status: 'past_due' });
    expect(within(await screen.findByTestId('next-changes')).queryByRole('button')).not.toBeInTheDocument();
  });
});
