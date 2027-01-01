import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import enErrors from '../locales/en/errors.json';
import { initI18n, setLocale } from '../i18n';
import { AuthProvider } from '../auth/AuthProvider';
import { SubscriptionProvider } from '../auth/SubscriptionProvider';
import { STALE_TEXT, staleBody } from '../test/staleText';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { Projects } from './Projects';
import { meReply, READ_ONLY, sub, TRIAL_2 } from '../test/subscriptionFixtures';

const ACTIVE = sub({ planId: 'PROFESSIONAL' });

const project = (id: string, name: string, status = 'ACTIVE') => ({
  id, name, status, extraSeats: 0, storekeeperCanEnterPrices: false,
  requireApprovalOverPlan: false, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
  });

function renderScreen() {
  return render(
    <AuthProvider>
      <SubscriptionProvider>
        <MemoryRouter><Projects /></MemoryRouter>
      </SubscriptionProvider>
    </AuthProvider>,
  );
}

const posts = (mock: ReturnType<typeof stubApi>) =>
  callsTo(mock, '/projects').filter(([, init]) => init?.method === 'POST');

const TWO = [project('p1', 'Westlands Tower'), project('p2', 'Kilimani Villas')];

describe('Projects', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists the projects and says how many of the plan are in use', async () => {
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
    });
    renderScreen();
    expect(await screen.findByText('Westlands Tower')).toBeInTheDocument();
    expect(screen.getByText('Kilimani Villas')).toBeInTheDocument();
    expect(screen.getByText('2 of 3 projects in use')).toBeInTheDocument();
    // A project name is user text: isolated so it cannot reorder an Arabic row.
    expect(screen.getByText('Westlands Tower').tagName).toBe('BDI');
  });

  it('uses the singular in English for a limit of one', async () => {
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: [], usage: { used: 1, max: 1 } }),
    });
    renderScreen();
    expect(await screen.findByText('1 of 1 project in use')).toBeInTheDocument();
  });

  it('marks an archived project', async () => {
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: [project('p1', 'Old Site', 'ARCHIVED'), TWO[0]], usage: { used: 1, max: 3 } }),
    });
    renderScreen();
    const archivedRow = (await screen.findByText('Old Site')).closest('li')!;
    expect(within(archivedRow).getByText('Archived')).toBeInTheDocument();
    // Control: an active project in the same list carries no such mark.
    const activeRow = screen.getByText('Westlands Tower').closest('li')!;
    expect(within(activeRow).queryByText('Archived')).not.toBeInTheDocument();
  });

  it('enables Add project while the plan has room', async () => {
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
    });
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Add project' })).toBeEnabled();
    expect(screen.queryByText(/project limit is reached/)).not.toBeInTheDocument();
  });

  it('disables Add project and explains why when the plan limit is reached', async () => {
    // usage reaches only company-wide roles, so this is a MANAGEMENT user.
    const fetchMock = stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: TWO, usage: { used: 3, max: 3 } }),
    });
    renderScreen();
    const add = await screen.findByRole('button', { name: 'Add project' });
    expect(add).toBeDisabled();
    expect(screen.getByText(/project limit is reached/)).toBeInTheDocument();
    expect(screen.getByLabelText('Project name')).toBeDisabled();
    expect(posts(fetchMock)).toHaveLength(0);
  });

  it.each([
    ['BASIC', true],
    ['PROFESSIONAL', true],
    ['ENTERPRISE', false],
  ])('at the limit on %s, links to billing to buy an extra project (upgrade offered: %s)', async (planId, upgrade) => {
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/me': meReply({ ...ACTIVE, planId }),
      '/projects': reply(200, { projects: TWO, usage: { used: 3, max: 3 }, extraProjects: 0 }),
    });
    renderScreen();
    const link = await screen.findByRole('link', { name: 'Buy an extra project' });
    expect(link).toHaveAttribute('href', '/settings/billing');
    expect(screen.getByRole('button', { name: 'Add project' })).toBeDisabled();
    await waitFor(() => {
      if (upgrade) expect(screen.getByText(/upgrade to a larger plan/i)).toBeInTheDocument();
      else expect(screen.queryByText(/upgrade/i)).not.toBeInTheDocument();
    });
  });

  it('shows no billing link while there is room', async () => {
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
    });
    renderScreen();
    await screen.findByRole('button', { name: 'Add project' });
    expect(screen.queryByRole('link', { name: 'Buy an extra project' })).not.toBeInTheDocument();
  });

  it('treats a plan with no limit as unlimited, not as already full', async () => {
    // max null means unlimited; `used >= null` is true for every used.
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: TWO, usage: { used: 2, max: null } }),
    });
    renderScreen();
    expect(await screen.findByRole('button', { name: 'Add project' })).toBeEnabled();
    expect(screen.getByText('2 projects in use. Your plan has no limit.')).toBeInTheDocument();
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'STORES_MANAGER'])(
    'shows %s no Add project control at all, not a disabled one',
    async (role) => {
      // The first two get no usage from the API (HANDOVER section 4). STORES_MANAGER does,
      // but POST /projects is MANAGEMENT-only, so a control would only ever be refused.
      stubApi({
        '/auth/refresh': sessionAs(role),
        '/projects': reply(
          200,
          role === 'STORES_MANAGER' ? { projects: TWO, usage: { used: 2, max: 3 } } : { projects: TWO },
        ),
      });
      renderScreen();
      expect(await screen.findByText('Westlands Tower')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add project' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Project name')).not.toBeInTheDocument();
      expect(screen.queryByText(/project limit is reached/)).not.toBeInTheDocument();
    },
  );

  it('shows no usage line when the API sends none', async () => {
    stubApi({
      '/auth/refresh': sessionAs('STOREKEEPER'),
      '/projects': reply(200, { projects: [TWO[0]] }),
    });
    renderScreen();
    expect(await screen.findByText('Westlands Tower')).toBeInTheDocument();
    expect(screen.queryByText(/projects in use/)).not.toBeInTheDocument();
  });

  it('shows the server PLAN_PROJECT_LIMIT message when creation is refused', async () => {
    // The page believes there is room (2 of 3) but the server disagrees: the UI is not the guard.
    const fetchMock = stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': (init) =>
        init.method === 'POST'
          ? reply(409, { code: 'PLAN_PROJECT_LIMIT' })
          : reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
    });
    renderScreen();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Project name'), 'Karen Annex');
    await user.click(screen.getByRole('button', { name: 'Add project' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.PLAN_PROJECT_LIMIT);
    expect(posts(fetchMock)).toHaveLength(1);
    expect(bodyOf(posts(fetchMock)[0])).toEqual({ name: 'Karen Annex' });
  });

  it('adds the project and shows it in the refreshed list', async () => {
    let created = false;
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': (init) => {
        if (init.method === 'POST') {
          created = true;
          return reply(201, project('p3', 'Karen Annex'));
        }
        return reply(200, {
          projects: created ? [...TWO, project('p3', 'Karen Annex')] : TWO,
          usage: { used: created ? 3 : 2, max: 3 },
        });
      },
    });
    renderScreen();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Project name'), '  Karen Annex ');
    await user.click(screen.getByRole('button', { name: 'Add project' }));

    expect(await screen.findByText('Karen Annex')).toBeInTheDocument();
    expect(screen.getByText('3 of 3 projects in use')).toBeInTheDocument();
    // The field is cleared and, the plan now full, Add is disabled with its reason.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add project' })).toBeDisabled());
    expect(screen.getByLabelText('Project name')).toHaveValue('');
  });

  it('does not send a name that is too short', async () => {
    const fetchMock = stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
    });
    renderScreen();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Project name'), 'K');
    await user.click(screen.getByRole('button', { name: 'Add project' }));
    expect(await screen.findByText(enErrors.issue.need.name2)).toBeInTheDocument();
    expect(posts(fetchMock)).toHaveLength(0);
  });

  it('shows the error and a retry when the list cannot be loaded', async () => {
    let fail = true;
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': () =>
        fail ? reply(500, { code: 'INTERNAL' }) : reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
    });
    renderScreen();
    expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.INTERNAL);
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Westlands Tower')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  describe('in Arabic', () => {
    beforeEach(async () => { await setLocale('ar'); });

    it('renders in Arabic with dir=rtl', async () => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
      });
      renderScreen();
      expect(await screen.findByRole('heading', { name: 'المشاريع', level: 1 })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'إضافة مشروع' })).toBeInTheDocument();
      expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    });

    it('uses Western digits for the project count in Arabic', async () => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
      });
      renderScreen();
      const usage = await screen.findByText('2 من 3 مشاريع قيد الاستخدام');
      expect(usage.textContent).not.toMatch(/[٠-٩۰-۹]/);
    });

    // Arabic has singular, dual, few, many and other forms; each count must read correctly.
    it.each([
      [1, '0 من مشروع واحد قيد الاستخدام'],
      [2, '0 من مشروعين قيد الاستخدام'],
      [3, '0 من 3 مشاريع قيد الاستخدام'],
      [11, '0 من 11 مشروعاً قيد الاستخدام'],
      [100, '0 من 100 مشروع قيد الاستخدام'],
    ])('uses the right plural form for a limit of %i', async (max, text) => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: [], usage: { used: 0, max } }),
      });
      renderScreen();
      expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it.each([
      [1, 'مشروع واحد قيد الاستخدام. خطتك بلا حد أقصى.'],
      [2, 'مشروعان قيد الاستخدام. خطتك بلا حد أقصى.'],
      [5, '5 مشاريع قيد الاستخدام. خطتك بلا حد أقصى.'],
    ])('uses the right plural form on an unlimited plan with %i in use', async (used, text) => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: [], usage: { used, max: null } }),
      });
      renderScreen();
      expect(await screen.findByText(text)).toBeInTheDocument();
    });
  });

  it('links each project to its lists for a STORES_MANAGER only', async () => {
    stubApi({ '/auth/refresh': sessionAs('STORES_MANAGER'), '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }) });
    renderScreen();
    const links = await screen.findAllByRole('link', { name: /Lists for/ });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '/settings/projects/p1/lists');
  });

  describe('project settings toggles (ruling M3a-R12)', () => {
    const patches = (mock: ReturnType<typeof stubApi>, id: string) =>
      callsTo(mock, `/projects/${id}`).filter(([, init]) => init?.method === 'PATCH');
    const rowOf = async (name: string) => (await screen.findByText(name)).closest('li')!;

    it('MANAGEMENT turns on approval beyond plan for one project with PATCH /projects/:id', async () => {
      const mock = stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
        '/projects/p1': reply(200, { ...TWO[0], requireApprovalOverPlan: true }),
      });
      renderScreen();
      const row = await rowOf('Westlands Tower');
      const approval = within(row).getByRole('checkbox', { name: 'Issues beyond plan need approval' });
      const prices = within(row).getByRole('checkbox', { name: 'Storekeepers may enter prices' });
      expect(approval).not.toBeChecked();
      expect(prices).not.toBeChecked();
      await userEvent.setup().click(approval);
      await waitFor(() => expect(approval).toBeChecked());
      expect(patches(mock, 'p1')).toHaveLength(1);
      expect(bodyOf(patches(mock, 'p1')[0])).toEqual({ requireApprovalOverPlan: true });
      expect(patches(mock, 'p2')).toHaveLength(0);
    });

    it('a STORES_MANAGER sets storekeeperCanEnterPrices', async () => {
      const mock = stubApi({
        '/auth/refresh': sessionAs('STORES_MANAGER'),
        '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
        '/projects/p2': reply(200, { ...TWO[1], storekeeperCanEnterPrices: true }),
      });
      renderScreen();
      const prices = within(await rowOf('Kilimani Villas')).getByRole('checkbox', { name: 'Storekeepers may enter prices' });
      await userEvent.setup().click(prices);
      await waitFor(() => expect(prices).toBeChecked());
      expect(bodyOf(patches(mock, 'p2')[0])).toEqual({ storekeeperCanEnterPrices: true });
    });

    it('shows the current values, and a refused change is explained and reverted', async () => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: [{ ...TWO[0], requireApprovalOverPlan: true }], usage: { used: 1, max: 3 } }),
        '/projects/p1': reply(403, { code: 'FORBIDDEN' }),
      });
      renderScreen();
      const row = await rowOf('Westlands Tower');
      const approval = within(row).getByRole('checkbox', { name: 'Issues beyond plan need approval' });
      expect(approval).toBeChecked();
      await userEvent.setup().click(approval);
      expect(await within(row).findByRole('alert')).toHaveTextContent(enErrors.FORBIDDEN);
      expect(approval).toBeChecked();
    });

    it('offers no toggles to other roles', async () => {
      stubApi({
        '/auth/refresh': sessionAs('ACCOUNTANT'),
        '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
      });
      renderScreen();
      expect(await screen.findByText('Westlands Tower')).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    });

    it('an archived project shows no toggles (the API refuses changes to it)', async () => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: [project('p1', 'Old Site', 'ARCHIVED'), TWO[1]], usage: { used: 1, max: 3 } }),
      });
      renderScreen();
      expect(within(await rowOf('Old Site')).queryByRole('checkbox')).not.toBeInTheDocument();
      expect(within(await rowOf('Kilimani Villas')).getAllByRole('checkbox')).toHaveLength(2);
    });

    it.each(['en', 'ar'] as const)('on STALE_WRITE offers reload (%s)', async (locale) => {
      await setLocale(locale);
      const text = STALE_TEXT[locale];
      let reads = 0;
      const mock = stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': () => {
          reads += 1;
          const p1 = reads === 1 ? { ...TWO[0], version: 2 } : { ...TWO[0], storekeeperCanEnterPrices: true, version: 3 };
          return reply(200, { projects: [p1], usage: { used: 1, max: 3 } });
        },
        '/projects/p1': (init) => {
          const sent = JSON.parse(init.body as string) as { version?: number };
          return sent.version === 3
            ? reply(200, { ...TWO[0], storekeeperCanEnterPrices: true, requireApprovalOverPlan: true, version: 4 })
            : reply(409, staleBody({ ...TWO[0], storekeeperCanEnterPrices: true, version: 3 }));
        },
      });
      renderScreen();
      const row = await rowOf('Westlands Tower');
      const [approval] = within(row).getAllByRole('checkbox');
      await userEvent.setup().click(approval!);

      // The save carried the loaded version; refused, the box keeps the stored value and Reload is offered.
      expect(await within(row).findByText(text.message)).toBeInTheDocument();
      expect(bodyOf(patches(mock, 'p1')[0])).toEqual({ requireApprovalOverPlan: true, version: 2 });
      expect(approval).not.toBeChecked();

      await userEvent.setup().click(within(row).getByRole('button', { name: text.reload }));
      // The list is read again: the other user's change shows, the message goes, and the next save is from version 3.
      await waitFor(() => expect(reads).toBe(2));
      const [again, prices] = within(await rowOf('Westlands Tower')).getAllByRole('checkbox');
      await waitFor(() => expect(prices).toBeChecked());
      expect(screen.queryByText(text.message)).not.toBeInTheDocument();
      await userEvent.setup().click(again!);
      await waitFor(() => expect(again).toBeChecked());
      expect(bodyOf(patches(mock, 'p1')[1])).toEqual({ requireApprovalOverPlan: true, version: 3 });
    });

    it('labels the toggles in Arabic', async () => {
      await setLocale('ar');
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: [TWO[0]], usage: { used: 1, max: 3 } }),
      });
      renderScreen();
      const row = await rowOf('Westlands Tower');
      expect(within(row).getByRole('checkbox', { name: 'الصرف فوق المخطط يحتاج موافقة' })).toBeInTheDocument();
      expect(within(row).getByRole('checkbox', { name: 'أمين المخزن يُدخل الأسعار' })).toBeInTheDocument();
    });
  });

  describe('restoring a project (D-238)', () => {
    const OLD = project('p3', 'Old Site', 'ARCHIVED');
    const rowOf = async (name: string) => (await screen.findByText(name)).closest('li')!;
    const show = (role: string, old: Record<string, unknown>, more: Parameters<typeof stubApi>[0] = {}) => {
      const mock = stubApi({
        '/auth/refresh': sessionAs(role),
        '/me': meReply(ACTIVE),
        '/projects': reply(200, { projects: [TWO[0], old], usage: { used: 1, max: 3 } }),
        ...more,
      });
      renderScreen();
      return mock;
    };
    const confirmRestore = async () => {
      const row = await rowOf('Old Site');
      const user = userEvent.setup();
      await user.click(within(row).getByRole('button', { name: 'Restore Old Site' }));
      await user.click(within(row).getByRole('button', { name: 'Restore project' }));
      return row;
    };

    it('MANAGEMENT restores an archived project after confirming, and it counts against the plan again', async () => {
      const mock = show('MANAGEMENT', OLD, { '/projects/p3/restore': reply(201, { ...OLD, status: 'ACTIVE' }) });
      expect(within(await rowOf('Westlands Tower')).queryByRole('button', { name: /^Restore/ })).not.toBeInTheDocument();
      const row = await rowOf('Old Site');
      await userEvent.setup().click(within(row).getByRole('button', { name: 'Restore Old Site' }));
      expect(callsTo(mock, '/projects/p3/restore')).toHaveLength(0);
      expect(within(row).queryByText(/extra seats do not come back/)).not.toBeInTheDocument();
      await userEvent.setup().click(within(row).getByRole('button', { name: 'Restore project' }));
      await waitFor(() => expect(within(row).queryByText('Archived')).not.toBeInTheDocument());
      expect(callsTo(mock, '/projects/p3/restore')).toHaveLength(1);
      expect(screen.getByText('2 of 3 projects in use')).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: 'Archive Old Site' })).toBeInTheDocument();
    });

    it('says that extra seats do not come back after the trial, and not during it', async () => {
      show('MANAGEMENT', { ...OLD, extraSeats: 2 });
      let row = await rowOf('Old Site');
      await userEvent.setup().click(within(row).getByRole('button', { name: 'Restore Old Site' }));
      expect(await within(row).findByText(/extra seats do not come back/)).toBeInTheDocument();
      cleanup();

      show('MANAGEMENT', { ...OLD, extraSeats: 2 }, { '/me': meReply(TRIAL_2) });
      row = await rowOf('Old Site');
      await userEvent.setup().click(within(row).getByRole('button', { name: 'Restore Old Site' }));
      await waitFor(() => expect(within(row).queryByText(/extra seats do not come back/)).not.toBeInTheDocument());
    });

    it('shows why it was refused and keeps the project archived: the plan, and too many people', async () => {
      show('MANAGEMENT', OLD, { '/projects/p3/restore': reply(409, { code: 'PLAN_PROJECT_LIMIT' }) });
      const row = await confirmRestore();
      expect(await within(row).findByRole('alert')).toHaveTextContent(enErrors.PLAN_PROJECT_LIMIT);
      expect(within(row).getByText('Archived')).toBeInTheDocument();
      cleanup();

      show('MANAGEMENT', OLD, { '/projects/p3/restore': reply(409, { code: 'SEAT_LIMIT' }) });
      expect(await within(await confirmRestore()).findByRole('alert')).toHaveTextContent(/More people are active in this project/);
    });

    it('is absent for a STORES_MANAGER', async () => {
      show('STORES_MANAGER', OLD);
      expect(within(await rowOf('Old Site')).queryByRole('button', { name: /^Restore/ })).not.toBeInTheDocument();
    });

    it('is offered in Arabic', async () => {
      await setLocale('ar');
      show('MANAGEMENT', OLD);
      const row = await rowOf('Old Site');
      await userEvent.setup().click(within(row).getByRole('button', { name: 'استعادة Old Site' }));
      expect(within(row).getByRole('button', { name: 'استعادة المشروع' })).toBeInTheDocument();
    });
  });

  describe('archiving a project (M6 leftover)', () => {
    const archives = (mock: ReturnType<typeof stubApi>, id: string) =>
      callsTo(mock, `/projects/${id}/archive`).filter(([, init]) => init?.method === 'POST');
    const rowOf = async (name: string) => (await screen.findByText(name)).closest('li')!;

    it('MANAGEMENT archives an active project after confirming', async () => {
      const confirm = vi.spyOn(window, 'confirm');
      const mock = stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: [TWO[0], project('p3', 'Old Site', 'ARCHIVED')], usage: { used: 1, max: 3 } }),
        '/projects/p1/archive': reply(201, { ...TWO[0], status: 'ARCHIVED' }),
      });
      renderScreen();
      const row = await rowOf('Westlands Tower');
      expect(within(await rowOf('Old Site')).queryByRole('button', { name: /^Archive/ })).not.toBeInTheDocument();
      const user = userEvent.setup();
      await user.click(within(row).getByRole('button', { name: 'Archive Westlands Tower' }));
      // Inline confirm: nothing is sent until it is confirmed, and cancel backs out.
      expect(archives(mock, 'p1')).toHaveLength(0);
      await user.click(within(row).getByRole('button', { name: 'Cancel' }));
      expect(archives(mock, 'p1')).toHaveLength(0);
      await user.click(within(row).getByRole('button', { name: 'Archive Westlands Tower' }));
      await user.click(within(row).getByRole('button', { name: 'Archive project' }));
      await waitFor(() => expect(within(row).getByText('Archived')).toBeInTheDocument());
      expect(archives(mock, 'p1')).toHaveLength(1);
      expect(within(row).queryByRole('button', { name: /^Archive/ })).not.toBeInTheDocument();
      expect(screen.getByText('0 of 3 projects in use')).toBeInTheDocument();
      expect(confirm).not.toHaveBeenCalled();
    });

    it('is present while the subscription is READ_ONLY (archiving frees a project; the API allows it)', async () => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/me': meReply(READ_ONLY),
        '/projects': reply(200, { projects: [TWO[0]], usage: { used: 1, max: 3 } }),
      });
      renderScreen();
      const button = within(await rowOf('Westlands Tower')).getByRole('button', { name: 'Archive Westlands Tower' });
      await screen.findByTestId('read-only-reason');
      expect(button).toBeEnabled();
    });

    it('is absent for a STORES_MANAGER', async () => {
      stubApi({
        '/auth/refresh': sessionAs('STORES_MANAGER'),
        '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }),
      });
      renderScreen();
      expect(await screen.findByText('Westlands Tower')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Archive/ })).not.toBeInTheDocument();
    });

    it('shows the translated error when the API refuses, and keeps the project active', async () => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: [TWO[0]], usage: { used: 1, max: 3 } }),
        '/projects/p1/archive': reply(409, { code: 'PROJECT_HAS_TRANSFERS_IN_TRANSIT' }),
      });
      renderScreen();
      const row = await rowOf('Westlands Tower');
      const user = userEvent.setup();
      await user.click(within(row).getByRole('button', { name: 'Archive Westlands Tower' }));
      await user.click(within(row).getByRole('button', { name: 'Archive project' }));
      expect(await within(row).findByRole('alert')).toHaveTextContent(enErrors.PROJECT_HAS_TRANSFERS_IN_TRANSIT);
      expect(within(row).queryByText('Archived')).not.toBeInTheDocument();
    });

    it('is offered in Arabic', async () => {
      await setLocale('ar');
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, { projects: [TWO[0]], usage: { used: 1, max: 3 } }),
      });
      renderScreen();
      const row = await rowOf('Westlands Tower');
      await userEvent.setup().click(within(row).getByRole('button', { name: 'أرشفة Westlands Tower' }));
      expect(within(row).getByRole('button', { name: 'أرشفة المشروع' })).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: 'إلغاء' })).toBeInTheDocument();
    });
  });

  it('offers MANAGEMENT no lists link: they are the stores manager\'s to maintain', async () => {
    stubApi({ '/auth/refresh': sessionAs('MANAGEMENT'), '/projects': reply(200, { projects: TWO, usage: { used: 2, max: 3 } }) });
    renderScreen();
    expect(await screen.findByText('Westlands Tower')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Lists for/ })).not.toBeInTheDocument();
  });
});
