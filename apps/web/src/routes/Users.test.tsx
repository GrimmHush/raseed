import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import enErrors from '../locales/en/errors.json';
import { initI18n, setLocale } from '../i18n';
import { AuthProvider } from '../auth/AuthProvider';
import { bodyOf, callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { Users } from './Users';

// Real UUIDs: the shared schema requires homeProjectId to be one.
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const PASSWORD = 'kT7mQ4xWpR9vNc2Z';

const project = (id: string, name: string, status = 'ACTIVE') => ({
  id, name, status, extraSeats: 0, storekeeperCanEnterPrices: false,
  requireApprovalOverPlan: false, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});

const user = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, name, email: `${id}@example.co.ke`, phone: null, role: 'STOREKEEPER', homeProjectId: P1,
  locale: 'en', active: true, lastLoginAt: null, createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z', ...over,
});

const ME = user('u', 'Saif', { role: 'MANAGEMENT' });
const AMINA = user('u2', 'Amina Wanjiru');
const OTIENO = user('u3', 'Otieno Odhiambo', { active: false });
const PROJECTS = reply(200, { projects: [project(P1, 'Westlands Tower'), project(P2, 'Kilimani Villas')], usage: { used: 2, max: 3 } });
const LIST = `/users?projectId=${P1}`;

const sessionAs = (role: string, homeProjectId: string | null = P1) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
  });

const list = (users: unknown[], seats: { used: number; total: number } | null) => reply(200, { users, seats });

function renderScreen() {
  return render(
    <AuthProvider>
      <MemoryRouter><Users /></MemoryRouter>
    </AuthProvider>,
  );
}

const writes = (mock: ReturnType<typeof stubApi>, path: string) =>
  callsTo(mock, path).filter(([, init]) => init?.method === 'POST' || init?.method === 'PATCH');

/** A signed-in MANAGEMENT user looking at Westlands Tower with the given list. */
function manage(users: unknown[], seats: { used: number; total: number } | null, extra: Parameters<typeof stubApi>[0] = {}) {
  return stubApi({
    '/auth/refresh': sessionAs('MANAGEMENT'),
    '/projects': PROJECTS,
    [LIST]: list(users, seats),
    ...extra,
  });
}

async function fillNewUser(u: ReturnType<typeof userEvent.setup>, name = 'Wanjiku Kamau', labels = { name: 'Name', email: 'Email' }) {
  await u.type(await screen.findByLabelText(labels.name), name);
  await u.type(screen.getByLabelText(labels.email), 'wanjiku@example.co.ke');
}

describe('Users', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  describe('the seat counter', () => {
    it('shows the seat counter as "2 of 3 used"', async () => {
      manage([ME, AMINA], { used: 2, total: 3 });
      renderScreen();
      expect(await screen.findByText('2 of 3 seats used')).toBeInTheDocument();
    });

    it('uses the singular for a single seat', async () => {
      manage([ME], { used: 1, total: 1 });
      renderScreen();
      expect(await screen.findByText('1 of 1 seat used')).toBeInTheDocument();
    });

    it('asks for the seats of the project it is showing', async () => {
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, {
        [`/users?projectId=${P2}`]: list([], { used: 0, total: 5 }),
      });
      renderScreen();
      await screen.findByText('2 of 3 seats used');
      await userEvent.setup().selectOptions(screen.getByLabelText('Project'), P2);
      expect(await screen.findByText('0 of 5 seats used')).toBeInTheDocument();
      expect(callsTo(mock, `/users?projectId=${P2}`)).toHaveLength(1);
    });

    it('opens on the project a link names (D-233)', async () => {
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, { [`/users?projectId=${P2}`]: list([], { used: 0, total: 5 }) });
      render(<AuthProvider><MemoryRouter initialEntries={[`/settings/users?project=${P2}`]}><Users /></MemoryRouter></AuthProvider>);
      expect(await screen.findByText('0 of 5 seats used')).toBeInTheDocument();
      expect(screen.getByLabelText('Project')).toHaveValue(P2);
      expect(callsTo(mock, LIST)).toHaveLength(0);
    });

    // M22 Task 7: company-wide users carry a home project (D-015), so the users are asked for at once.
    it('asks for the users before the project list answers', async () => {
      const projects = deferred<Reply>();
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, { '/projects': () => projects.promise });
      renderScreen();
      await waitFor(() => expect(callsTo(mock, LIST)).toHaveLength(1));
      projects.resolve(PROJECTS);
      expect(await screen.findByText('2 of 3 seats used')).toBeInTheDocument();
      expect(callsTo(mock, LIST)).toHaveLength(1);
    });

    it('shows a failed users read when there is no project at all', async () => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT', null),
        '/projects': reply(200, { projects: [], usage: { used: 0, max: 3 } }),
        '/users': reply(500, { code: 'INTERNAL' }),
      });
      renderScreen();
      expect(await screen.findByRole('alert')).toBeInTheDocument();
    });

    it('treats seats: null as "no project yet", not as an error', async () => {
      // A MANAGEMENT user with no home project, before any project exists: every new company.
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT', null),
        '/projects': reply(200, { projects: [], usage: { used: 0, max: 3 } }),
        '/users': list([ME], null),
      });
      renderScreen();
      expect(await screen.findByText('Saif')).toBeInTheDocument();
      expect(screen.getByText(/Create a project/)).toBeInTheDocument();
      expect(screen.queryByText(/seats? used/)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      // Without a project there is nowhere to put a new user.
      expect(screen.queryByRole('button', { name: 'Add user' })).not.toBeInTheDocument();
    });

    it('enables "Add user" while a seat is free', async () => {
      manage([ME, AMINA], { used: 2, total: 3 });
      renderScreen();
      expect(await screen.findByRole('button', { name: 'Add user' })).toBeEnabled();
      expect(screen.queryByText(/Every seat in this project is in use/)).not.toBeInTheDocument();
    });

    it('disables "Add user" when every seat is taken, and sends nothing', async () => {
      const mock = manage([ME, AMINA, user('u4', 'Third')], { used: 3, total: 3 });
      renderScreen();
      const add = await screen.findByRole('button', { name: 'Add user' });
      expect(add).toBeDisabled();
      expect(screen.getByText(/Every seat in this project is in use/)).toBeInTheDocument();
      expect(writes(mock, '/users')).toHaveLength(0);
    });

    it('shows the SEAT_LIMIT message when the server refuses, and re-reads the seats', async () => {
      // The page believes there is a seat (2 of 3); the server says otherwise. The UI is not the guard.
      let calls = 0;
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, {
        [LIST]: () => (calls++ === 0 ? list([ME, AMINA], { used: 2, total: 3 }) : list([ME, AMINA, user('u4', 'Third')], { used: 3, total: 3 })),
        '/users': reply(409, { code: 'SEAT_LIMIT' }),
      });
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.SEAT_LIMIT);
      expect(writes(mock, '/users')).toHaveLength(1);
      expect(await screen.findByText('3 of 3 seats used')).toBeInTheDocument();
    });
  });

  describe('who sees what', () => {
    it('shows STORES_MANAGER the list and the counter but no controls', async () => {
      stubApi({
        '/auth/refresh': sessionAs('STORES_MANAGER'),
        '/projects': PROJECTS,
        [LIST]: list([ME, AMINA, OTIENO], { used: 2, total: 3 }),
      });
      renderScreen();
      expect(await screen.findByText('Amina Wanjiru')).toBeInTheDocument();
      expect(screen.getByText('2 of 3 seats used')).toBeInTheDocument();
      for (const name of [/^Add user/, /^Edit/, /^Deactivate/, /^Reactivate/]) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
      expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
      // T-09e: the screen says why there are no controls.
      expect(screen.getByRole('note')).toHaveTextContent('View only. Only management can add, edit or deactivate users.');
    });

    it('offers MANAGEMENT the controls on other users, but none on their own row', async () => {
      manage([ME, AMINA], { used: 2, total: 3 });
      renderScreen();
      const aminaRow = (await screen.findByText('Amina Wanjiru')).closest('li')!;
      expect(screen.queryByText(/^View only/)).not.toBeInTheDocument();
      expect(within(aminaRow).getByRole('button', { name: /^Edit/ })).toBeInTheDocument();
      expect(within(aminaRow).getByRole('button', { name: /^Deactivate/ })).toBeInTheDocument();
      // The API refuses changing yourself (SELF_CHANGE), so the control is withheld.
      const myRow = screen.getByText('Saif').closest('li')!;
      expect(within(myRow).queryByRole('button')).not.toBeInTheDocument();
    });

    it('O6 (D-109): MANAGEMENT sees each user\'s last sign-in with device and IP; a user who never signed in says so', async () => {
      const signedIn = user('u2', 'Amina Wanjiru', {
        lastLoginAt: '2026-11-18T07:30:00.000Z', lastLoginDevice: 'Chrome 119 · Android', lastLoginIp: '203.0.113.7', lastLoginDeviceId: 'a1b2c3d4-e5f6-4000-8000-000000000000',
      });
      manage([ME, signedIn, user('u4', 'Never Here')], { used: 3, total: 3 });
      renderScreen();
      const row = (await screen.findByText('Amina Wanjiru')).closest('li')!;
      const last = within(row).getByTestId('last-sign-in');
      expect(last).toHaveTextContent('Last sign-in');
      expect(last).toHaveTextContent('2026');
      expect(last).toHaveTextContent('Chrome 119 · Android');
      expect(last).toHaveTextContent('203.0.113.7');
      expect(last).toHaveTextContent('a1b2c3d4');
      expect(within(screen.getByText('Never Here').closest('li')!).getByTestId('last-sign-in')).toHaveTextContent('Never signed in');
    });

    it('O6 (D-109): STORES_MANAGER keeps the plain list, with no last sign-in line', async () => {
      stubApi({
        '/auth/refresh': sessionAs('STORES_MANAGER'),
        '/projects': PROJECTS,
        [LIST]: list([ME, user('u2', 'Amina Wanjiru', { lastLoginAt: '2026-11-18T07:30:00.000Z' })], { used: 2, total: 3 }),
      });
      renderScreen();
      expect(await screen.findByText('Amina Wanjiru')).toBeInTheDocument();
      expect(screen.queryByTestId('last-sign-in')).not.toBeInTheDocument();
      expect(screen.queryByText(/Last sign-in/)).not.toBeInTheDocument();
    });

    it('isolates a name and a contact so they cannot reorder an Arabic row', async () => {
      manage([AMINA], { used: 1, total: 3 });
      renderScreen();
      expect((await screen.findByText('Amina Wanjiru')).tagName).toBe('BDI');
      expect(screen.getByText('u2@example.co.ke').tagName).toBe('BDI');
    });
  });

  describe('switching project', () => {
    /** Two projects; the second one's answer is held until `release()` is called. */
    function slowSecond(second: 'ok' | 'fail' = 'ok') {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => { release = resolve; });
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': PROJECTS,
        [LIST]: list([ME, AMINA], { used: 2, total: 3 }),
        // A handler may return a promise: the stub's fetch awaits it.
        [`/users?projectId=${P2}`]: (() => gate.then(() => (second === 'ok'
          ? list([user('u7', 'Kilimani Clerk', { homeProjectId: P2 })], { used: 1, total: 1 })
          : reply(500, { code: 'INTERNAL' })))) as never,
      });
      return release;
    }

    it('shows no users or counter for the new project while its answer is in flight', async () => {
      const release = slowSecond();
      renderScreen();
      await screen.findByText('2 of 3 seats used');
      await userEvent.setup().selectOptions(screen.getByLabelText('Project'), P2);
      // The old project's figures must not sit under the new project's name.
      expect(screen.queryByText('2 of 3 seats used')).not.toBeInTheDocument();
      expect(screen.queryByText('Amina Wanjiru')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add user' })).not.toBeInTheDocument();
      release();
      expect(await screen.findByText('1 of 1 seat used')).toBeInTheDocument();
      // Control: the new project's own answer does render once it arrives.
      expect(screen.getByText('Kilimani Clerk')).toBeInTheDocument();
    });

    it('keeps the old project out of view when the new project fails to load', async () => {
      const release = slowSecond('fail');
      renderScreen();
      await screen.findByText('2 of 3 seats used');
      await userEvent.setup().selectOptions(screen.getByLabelText('Project'), P2);
      release();
      expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.INTERNAL);
      expect(screen.queryByText('2 of 3 seats used')).not.toBeInTheDocument();
      expect(screen.queryByText('Amina Wanjiru')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add user' })).not.toBeInTheDocument();
    });

    it('clears the sign-out notice when another project is chosen', async () => {
      manage([ME, AMINA], { used: 2, total: 3 }, {
        '/users/u2': reply(200, { user: { ...AMINA, role: 'ACCOUNTANT' }, reauthRequired: true }),
        [`/users?projectId=${P2}`]: list([], { used: 0, total: 3 }),
      });
      renderScreen();
      const u = userEvent.setup();
      await u.click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Edit/ }));
      await u.selectOptions(screen.getByLabelText('Role of Amina Wanjiru'), 'ACCOUNTANT');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('status')).toBeInTheDocument();
      await u.selectOptions(screen.getByLabelText('Project'), P2);
      await screen.findByText('0 of 3 seats used');
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
  });

  describe('archived projects', () => {
    const withArchived = (over: Parameters<typeof stubApi>[0] = {}) => stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': reply(200, { projects: [project(P1, 'Westlands Tower'), project(P2, 'Old Site', 'ARCHIVED')], usage: { used: 1, max: 3 } }),
      [LIST]: list([ME, AMINA], { used: 2, total: 3 }),
      [`/users?projectId=${P2}`]: list([], { used: 0, total: 3 }),
      ...over,
    });

    it('marks an archived project in the selector and keeps it selectable', async () => {
      withArchived();
      renderScreen();
      await screen.findByText('Amina Wanjiru');
      const select = screen.getByLabelText('Project');
      expect(within(select).getByRole('option', { name: 'Old Site (Archived)' })).toBeInTheDocument();
      // Control: an active project carries no mark.
      expect(within(select).getByRole('option', { name: 'Westlands Tower' })).toBeInTheDocument();
    });

    it('withholds the Add form when the selected project is archived', async () => {
      withArchived();
      renderScreen();
      const u = userEvent.setup();
      expect(await screen.findByRole('button', { name: 'Add user' })).toBeInTheDocument(); // active: offered
      await u.selectOptions(screen.getByLabelText('Project'), P2);
      expect(await screen.findByText('0 of 3 seats used')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add user' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    });

    it('does not offer an archived project to move a user into', async () => {
      withArchived();
      renderScreen();
      await userEvent.setup().click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Edit/ }));
      const options = within(screen.getByLabelText('Project of Amina Wanjiru')).getAllByRole('option').map((o) => o.textContent);
      expect(options).toEqual(['Westlands Tower']);
    });

    it('keeps the current archived project in the move-to select, but no other archived one', async () => {
      // A select whose current value is not among its options silently shows the wrong project.
      const homedInArchived = user('u5', 'Archived Hand', { homeProjectId: P2 });
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT'),
        '/projects': reply(200, {
          projects: [project(P1, 'Westlands Tower'), project(P2, 'Old Site', 'ARCHIVED'), project('33333333-3333-4333-8333-333333333333', 'Closed Site', 'ARCHIVED')],
          usage: { used: 1, max: 3 },
        }),
        [LIST]: list([ME, homedInArchived], { used: 2, total: 3 }),
      });
      renderScreen();
      await userEvent.setup().click(within((await screen.findByText('Archived Hand')).closest('li')!).getByRole('button', { name: /^Edit/ }));
      const select = screen.getByLabelText('Project of Archived Hand');
      expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Westlands Tower', 'Old Site']);
      expect(select).toHaveValue(P2);
    });

    it('selects the first project, not nothing, when every project is archived', async () => {
      stubApi({
        '/auth/refresh': sessionAs('MANAGEMENT', null),
        '/projects': reply(200, { projects: [project(P2, 'Old Site', 'ARCHIVED')], usage: { used: 0, max: 3 } }),
        [`/users?projectId=${P2}`]: list([ME], { used: 1, total: 3 }),
      });
      renderScreen();
      expect(await screen.findByText('1 of 3 seats used')).toBeInTheDocument();
      // The selector and the list agree about what is shown.
      expect(screen.getByLabelText('Project')).toHaveValue(P2);
      expect(screen.queryByRole('button', { name: 'Add user' })).not.toBeInTheDocument();
    });
  });

  describe('row controls name their user', () => {
    it('says which user an Edit, Deactivate or Reactivate button acts on', async () => {
      manage([ME, AMINA, OTIENO], { used: 2, total: 3 });
      renderScreen();
      await screen.findByText('Amina Wanjiru');
      expect(screen.getByRole('button', { name: 'Edit Amina Wanjiru' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Deactivate Amina Wanjiru' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reactivate Otieno Odhiambo' })).toBeInTheDocument();
    });

    it('M36: the phone menu of a user closes on Escape, back to its button, and when Edit is chosen', async () => {
      manage([ME, AMINA], { used: 2, total: 3 });
      renderScreen();
      const menu = await screen.findByRole('button', { name: /Amina Wanjiru$/, expanded: false });
      await userEvent.click(menu);
      expect(menu).toHaveAttribute('aria-expanded', 'true');
      screen.getByRole('button', { name: 'Edit Amina Wanjiru' }).focus();
      await userEvent.keyboard('{Escape}');
      expect(menu).toHaveAttribute('aria-expanded', 'false');
      expect(menu).toHaveFocus();
      await userEvent.click(menu);
      await userEvent.click(screen.getByRole('button', { name: 'Edit Amina Wanjiru' }));
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('button', { name: /Amina Wanjiru$/, expanded: false })).toBeInTheDocument();
    });
  });

  describe('inactive users', () => {
    it('shows a deactivated user as inactive and offers reactivation', async () => {
      manage([ME, AMINA, OTIENO], { used: 2, total: 3 });
      renderScreen();
      const row = (await screen.findByText('Otieno Odhiambo')).closest('li')!;
      expect(within(row).getByText('Inactive')).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: /^Reactivate/ })).toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /^Deactivate/ })).not.toBeInTheDocument();
      // Control: an active user carries neither the mark nor the reactivate action.
      const active = screen.getByText('Amina Wanjiru').closest('li')!;
      expect(within(active).queryByText('Inactive')).not.toBeInTheDocument();
      expect(within(active).queryByRole('button', { name: /^Reactivate/ })).not.toBeInTheDocument();
    });

    it('reactivates through the API (201) and shows the refreshed seat count', async () => {
      let reactivated = false;
      const mock = manage([ME, AMINA, OTIENO], { used: 2, total: 3 }, {
        [LIST]: () => (reactivated
          ? list([ME, AMINA, { ...OTIENO, active: true }], { used: 3, total: 3 })
          : list([ME, AMINA, OTIENO], { used: 2, total: 3 })),
        '/users/u3/reactivate': () => { reactivated = true; return reply(201, { user: { ...OTIENO, active: true }, reauthRequired: false }); },
      });
      renderScreen();
      const u = userEvent.setup();
      await u.click(within((await screen.findByText('Otieno Odhiambo')).closest('li')!).getByRole('button', { name: /^Reactivate/ }));
      expect(await screen.findByText('3 of 3 seats used')).toBeInTheDocument();
      expect(writes(mock, '/users/u3/reactivate')).toHaveLength(1);
      expect(within(screen.getByText('Otieno Odhiambo').closest('li')!).queryByText('Inactive')).not.toBeInTheDocument();
    });

    it('shows the SEAT_LIMIT message when reactivation is refused', async () => {
      manage([ME, AMINA, OTIENO], { used: 2, total: 3 }, { '/users/u3/reactivate': reply(409, { code: 'SEAT_LIMIT' }) });
      renderScreen();
      await userEvent.setup().click(within((await screen.findByText('Otieno Odhiambo')).closest('li')!).getByRole('button', { name: /^Reactivate/ }));
      expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.SEAT_LIMIT);
      expect(within(screen.getByText('Otieno Odhiambo').closest('li')!).getByText('Inactive')).toBeInTheDocument();
    });

    it('asks before deactivating and says what happens', async () => {
      let finish: () => void = () => undefined;
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, {
        '/users/u2/deactivate': () => new Promise((resolve) => { finish = () => resolve(reply(201, { user: { ...AMINA, active: false }, reauthRequired: false })); }),
      });
      renderScreen();
      const u = userEvent.setup();
      await u.click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Deactivate/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Deactivate Amina Wanjiru?' });
      expect(dialog).toHaveTextContent('They are signed out and cannot sign in until you reactivate them. Their records stay.');
      // Nothing is sent until the manager confirms; Cancel sends nothing either.
      expect(writes(mock, '/users/u2/deactivate')).toHaveLength(0);
      await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(writes(mock, '/users/u2/deactivate')).toHaveLength(0);

      await u.click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Deactivate/ }));
      const again = await screen.findByRole('dialog');
      await u.click(within(again).getByRole('button', { name: 'Deactivate' }));
      // Busy while the call runs: confirm shows it and Cancel cannot interrupt.
      await waitFor(() => expect(within(again).getByRole('button', { name: 'Deactivate' })).toHaveAttribute('aria-busy', 'true'));
      expect(within(again).getByRole('button', { name: 'Cancel' })).toBeDisabled();
      expect(writes(mock, '/users/u2/deactivate')).toHaveLength(1);
      finish();
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(writes(mock, '/users/u2/deactivate')).toHaveLength(1);
    });

    it('a refused deactivation closes the question and shows the error', async () => {
      manage([ME, AMINA], { used: 2, total: 3 }, { '/users/u2/deactivate': reply(403, { code: 'FORBIDDEN' }) });
      renderScreen();
      const u = userEvent.setup();
      await u.click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Deactivate/ }));
      await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Deactivate' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  describe('changing a role or project', () => {
    async function edit(reauthRequired: boolean) {
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, {
        '/users/u2': reply(200, { user: { ...AMINA, homeProjectId: P2 }, reauthRequired }),
      });
      renderScreen();
      const u = userEvent.setup();
      await u.click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Edit/ }));
      await u.selectOptions(screen.getByLabelText('Project of Amina Wanjiru'), P2);
      await u.click(screen.getByRole('button', { name: 'Save' }));
      return mock;
    }

    it('warns that changing a user project signs that user out, when the server says so', async () => {
      const mock = await edit(true);
      expect(await screen.findByRole('status')).toHaveTextContent('Amina Wanjiru has been signed out and must log in again.');
      // Only what changed is sent.
      expect(bodyOf(writes(mock, '/users/u2')[0])).toEqual({ homeProjectId: P2 });
    });

    it('shows no sign-out warning when the server does not require re-login', async () => {
      // Keyed off reauthRequired, not off what was sent: the same request, a different answer.
      const mock = await edit(false);
      await waitFor(() => expect(writes(mock, '/users/u2')).toHaveLength(1));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument());
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    it('sends nothing when nothing was changed', async () => {
      const mock = manage([ME, AMINA], { used: 2, total: 3 });
      renderScreen();
      const u = userEvent.setup();
      await u.click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Edit/ }));
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(writes(mock, '/users/u2')).toHaveLength(0);
      expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    });
  });

  /** M16 Task 5 (Ruling M16-h): MANAGEMENT corrects another user's email or phone in the same edit form. */
  describe('correcting an email or phone', () => {
    async function openEdit(over: Parameters<typeof stubApi>[0] = {}) {
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, {
        '/users/u2': reply(200, { user: { ...AMINA, email: 'amina@example.co.ke' }, reauthRequired: false }),
        ...over,
      });
      renderScreen();
      const u = userEvent.setup();
      await u.click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Edit/ }));
      return { mock, u };
    }

    it('shows the current contact and sends only the changed field, normalised', async () => {
      const { mock, u } = await openEdit();
      const email = screen.getByLabelText('Email of Amina Wanjiru');
      expect(email).toHaveValue('u2@example.co.ke');
      expect(screen.getByLabelText('Phone of Amina Wanjiru')).toHaveValue('');
      expect(screen.getByText('Changing the email sends a verification link to the new address and a notice to the old one.')).toBeInTheDocument();
      await u.clear(email);
      await u.type(email, ' Amina@Example.co.ke ');
      await u.type(screen.getByLabelText('Phone of Amina Wanjiru'), '0025 4712 345 678');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(writes(mock, '/users/u2')).toHaveLength(1));
      expect(bodyOf(writes(mock, '/users/u2')[0])).toEqual({ email: 'amina@example.co.ke', phone: '+254712345678' });
    });

    it('sends nothing for a re-cased email or a blanked field (a correction never removes a contact)', async () => {
      const { mock, u } = await openEdit();
      const email = screen.getByLabelText('Email of Amina Wanjiru');
      await u.clear(email);
      await u.type(email, 'U2@EXAMPLE.CO.KE');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
      await u.click(within(screen.getByText('Amina Wanjiru').closest('li')!).getByRole('button', { name: /^Edit/ }));
      await u.clear(screen.getByLabelText('Email of Amina Wanjiru'));
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(writes(mock, '/users/u2')).toHaveLength(0);
    });

    it('refuses a malformed email under the field and sends nothing', async () => {
      const { mock, u } = await openEdit();
      const email = screen.getByLabelText('Email of Amina Wanjiru');
      await u.clear(email);
      await u.type(email, 'not-an-email');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(email).toHaveAttribute('aria-invalid', 'true');
      expect(writes(mock, '/users/u2')).toHaveLength(0);
    });

    it("shows the server's EMAIL_TAKEN and keeps the form open", async () => {
      const { u } = await openEdit({ '/users/u2': reply(409, { requestId: 'r1', code: 'EMAIL_TAKEN' }) });
      const email = screen.getByLabelText('Email of Amina Wanjiru');
      await u.clear(email);
      await u.type(email, 'taken@example.co.ke');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    });
  });

  /**
   * M17 (M17-i): a de-identified user (`deIdentified`, from GET /users) cannot be given a contact, a name or access again
   * (409 USER_DE_IDENTIFIED), so the row offers neither the contact fields nor Reactivate. The server decides.
   */
  describe('a de-identified user', () => {
    const ERASED = user('u4', 'Former user #1', { email: null, active: false, deIdentified: true });

    it('offers no Reactivate and no contact fields, but still a role or project change', async () => {
      const mock = manage([ME, { ...OTIENO, deIdentified: false }, ERASED], { used: 1, total: 3 }, {
        '/users/u4': reply(200, { user: { ...ERASED, role: 'ACCOUNTANT' }, reauthRequired: true }),
      });
      renderScreen();
      const u = userEvent.setup();
      const row = (await screen.findByText('Former user #1')).closest('li')!;
      expect(within(row).getByText('Inactive')).toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /^Reactivate/ })).not.toBeInTheDocument();
      // Control: another inactive user, not de-identified, keeps Reactivate.
      expect(within(screen.getByText('Otieno Odhiambo').closest('li')!).getByRole('button', { name: /^Reactivate/ })).toBeInTheDocument();
      // No Reset password either (the API answers 409 USER_DE_IDENTIFIED); the control row keeps it.
      expect(within(row).queryByRole('button', { name: /^Reset password/ })).not.toBeInTheDocument();
      expect(within(screen.getByText('Otieno Odhiambo').closest('li')!).getByRole('button', { name: /^Reset password/ })).toBeInTheDocument();

      await u.click(within(row).getByRole('button', { name: /^Edit/ }));
      expect(screen.queryByLabelText('Email of Former user #1')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Phone of Former user #1')).not.toBeInTheDocument();
      await u.selectOptions(screen.getByLabelText('Role of Former user #1'), 'ACCOUNTANT');
      await u.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(writes(mock, '/users/u4')).toHaveLength(1));
      expect(bodyOf(writes(mock, '/users/u4')[0])).toEqual({ role: 'ACCOUNTANT' });
    });

    it('control: a user not de-identified keeps the contact fields', async () => {
      manage([ME, { ...AMINA, deIdentified: false }], { used: 2, total: 3 });
      renderScreen();
      await userEvent.setup().click(within((await screen.findByText('Amina Wanjiru')).closest('li')!).getByRole('button', { name: /^Edit/ }));
      expect(screen.getByLabelText('Email of Amina Wanjiru')).toBeInTheDocument();
      expect(screen.getByLabelText('Phone of Amina Wanjiru')).toBeInTheDocument();
    });
  });

  describe('adding a user and the temporary password', () => {
    function creating(extra: Parameters<typeof stubApi>[0] = {}) {
      return manage([ME], { used: 1, total: 3 }, {
        '/users': reply(201, { user: user('u9', 'Wanjiku Kamau'), temporaryPassword: PASSWORD, invited: false }),
        ...extra,
      });
    }

    it('sends the new user to the selected project', async () => {
      const mock = creating();
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      await u.selectOptions(screen.getByLabelText('Role'), 'STORES_MANAGER');
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      await screen.findByRole('dialog');
      expect(bodyOf(writes(mock, '/users')[0])).toEqual({
        name: 'Wanjiku Kamau', email: 'wanjiku@example.co.ke', role: 'STORES_MANAGER', homeProjectId: P1,
      });
    });

    it('does not send a user with no email or phone', async () => {
      const mock = creating();
      renderScreen();
      const u = userEvent.setup();
      await u.type(await screen.findByLabelText('Name'), 'Wanjiku Kamau');
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      expect(await screen.findByText(enErrors.CONTACT_REQUIRED)).toBeInTheDocument();
      expect(writes(mock, '/users')).toHaveLength(0);
    });

    it('shows the temporary password once and does not re-request it', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const err = vi.spyOn(console, 'error').mockImplementation(() => {});
      const mock = creating();
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      await u.click(screen.getByRole('button', { name: 'Add user' }));

      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(PASSWORD)).toBeInTheDocument();
      expect(dialog).toHaveTextContent('will not be shown again');
      expect(dialog).toHaveTextContent("If you lose it, reset this user's password to get a new one.");

      // Dismiss it deliberately.
      await u.click(within(dialog).getByRole('checkbox'));
      await u.click(within(dialog).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      // Gone from the page, never asked for again, and nowhere it could outlive the page.
      expect(document.body).not.toHaveTextContent(PASSWORD);
      expect(writes(mock, '/users')).toHaveLength(1);
      expect(callsTo(mock, LIST).length).toBeGreaterThan(1); // the list was re-read after creating...
      expect(JSON.stringify({ ...localStorage })).not.toContain(PASSWORD);
      expect(JSON.stringify({ ...sessionStorage })).not.toContain(PASSWORD);
      expect(window.location.href).not.toContain(PASSWORD);
      expect(JSON.stringify([...log.mock.calls, ...err.mock.calls])).not.toContain(PASSWORD);
      // ...and no URL we fetched carried it either.
      expect(mock.mock.calls.map(([url]) => String(url)).join('\n')).not.toContain(PASSWORD);
    });

    it('an invited user (M27): says the link was emailed, and the password only behind a button', async () => {
      creating({ '/users': reply(201, { user: user('u9', 'Wanjiku Kamau'), temporaryPassword: PASSWORD, invited: true }) });
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      const dialog = await screen.findByRole('dialog', { name: 'Wanjiku Kamau has been invited' });
      expect(dialog).toHaveTextContent('We emailed Wanjiku Kamau a link to set their own password. The link works once, for 72 hours.');
      expect(dialog).toHaveTextContent('If the address was wrong, correct the email or deactivate the user: either cancels the link.');
      expect(within(dialog).queryByText(PASSWORD)).toBeNull();
      await u.click(within(dialog).getByRole('button', { name: 'Show the temporary password instead' }));
      expect(within(dialog).getByText(PASSWORD)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Done' })).toBeDisabled();
      await u.click(within(dialog).getByRole('checkbox'));
      await u.click(within(dialog).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('an invited user can close the dialog without revealing the password', async () => {
      creating({ '/users': reply(201, { user: user('u9', 'Wanjiku Kamau'), temporaryPassword: PASSWORD, invited: true }) });
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      const dialog = await screen.findByRole('dialog', { name: 'Wanjiku Kamau has been invited' });
      await u.click(within(dialog).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(document.body).not.toHaveTextContent(PASSWORD);
    });

    it('copies the password to the clipboard and says so', async () => {
      creating();
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      const dialog = await screen.findByRole('dialog');
      await u.click(within(dialog).getByRole('button', { name: 'Copy password' }));
      expect(await navigator.clipboard.readText()).toBe(PASSWORD);
      expect(await within(dialog).findByText('Copied')).toBeInTheDocument();
    });

    it('cannot be dismissed by accident: not by Escape, not by the backdrop, not without confirming', async () => {
      creating();
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      const dialog = await screen.findByRole('dialog');
      const done = within(dialog).getByRole('button', { name: 'Done' });

      expect(done).toBeDisabled();
      await u.keyboard('{Escape}');
      await u.click(dialog.parentElement!); // the backdrop around the dialog
      await u.click(done);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText(PASSWORD)).toBeInTheDocument();

      // Control: the same dialog does close once the manager confirms they have the password.
      await u.click(within(dialog).getByRole('checkbox'));
      expect(done).toBeEnabled();
      await u.click(done);
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('makes the rest of the page inert while the password is showing, and live again after', async () => {
      creating();
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      const page = screen.getByRole('main').parentElement!;
      expect(page).not.toHaveAttribute('inert'); // control: not inert before the dialog
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      const dialog = await screen.findByRole('dialog');
      expect(page).toHaveAttribute('inert');
      expect(page).not.toContainElement(dialog);
      await u.click(within(dialog).getByRole('checkbox'));
      await u.click(within(dialog).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(page).not.toHaveAttribute('inert'));
    });

    it('lifts inert before it hands focus back to the Add user button', async () => {
      // Focus on an element inside an inert subtree is ignored, so the order matters. jsdom does not
      // enforce inertness; what it can show is the state of the page at the moment focus() is called.
      creating();
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      const page = screen.getByRole('main').parentElement!;
      const add = screen.getByRole('button', { name: 'Add user' });
      // Every hand-back is recorded: the page's own, and Dialog's restore to its opener (M12), which runs as it unmounts.
      let inertWhenFocused: boolean[] = [];
      const realFocus = add.focus.bind(add);
      const focus = vi.spyOn(add, 'focus').mockImplementation(() => { inertWhenFocused.push(page.hasAttribute('inert')); realFocus(); });
      await u.click(add);
      const dialog = await screen.findByRole('dialog');
      expect(page).toHaveAttribute('inert'); // control: it was inert while the dialog was open
      // Clicking focused the button once already (before any dialog); only the hand-back counts.
      focus.mockClear();
      inertWhenFocused = [];
      await u.click(within(dialog).getByRole('checkbox'));
      await u.click(within(dialog).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(focus).toHaveBeenCalled();
      expect(inertWhenFocused).not.toContain(true);
      expect(add).toHaveFocus();
    });

    it('asks the browser to confirm before the page is closed while the password is showing', async () => {
      creating();
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u);
      await u.click(screen.getByRole('button', { name: 'Add user' }));
      const dialog = await screen.findByRole('dialog');

      const whileOpen = new Event('beforeunload', { cancelable: true });
      fireEvent(window, whileOpen);
      expect(whileOpen.defaultPrevented).toBe(true);

      await u.click(within(dialog).getByRole('checkbox'));
      await u.click(within(dialog).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const afterwards = new Event('beforeunload', { cancelable: true });
      fireEvent(window, afterwards);
      expect(afterwards.defaultPrevented).toBe(false);
    });
  });

  describe('reset password (M8 Task 10, R8)', () => {
    const RESET = `/users/${AMINA.id}/reset-password`;

    it('offers MANAGEMENT a reset on other users only', async () => {
      manage([ME, AMINA, OTIENO], { used: 2, total: 3 });
      renderScreen();
      expect(await screen.findByRole('button', { name: 'Reset password for Amina Wanjiru' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Reset password for Otieno Odhiambo' })).toBeInTheDocument();
      // The API refuses resetting yourself: your own password is changed from the account menu.
      expect(screen.queryByRole('button', { name: 'Reset password for Saif' })).not.toBeInTheDocument();
    });

    it('asks first, then shows the temporary password the server returned', async () => {
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, { [RESET]: reply(201, { temporaryPassword: PASSWORD }) });
      renderScreen();
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Reset password for Amina Wanjiru' }));

      const confirm = await screen.findByRole('dialog', { name: 'Reset the password for Amina Wanjiru?' });
      expect(confirm).toHaveTextContent('signed out on every device');
      expect(callsTo(mock, RESET)).toHaveLength(0);
      await u.click(within(confirm).getByRole('button', { name: 'Reset password' }));

      const dialog = await screen.findByRole('dialog', { name: 'Temporary password for Amina Wanjiru' });
      expect(within(dialog).getByText(PASSWORD)).toBeInTheDocument();
      expect(callsTo(mock, RESET)).toHaveLength(1);
      expect(callsTo(mock, RESET)[0]?.[1]?.method).toBe('POST');

      await u.click(within(dialog).getByRole('checkbox'));
      await u.click(within(dialog).getByRole('button', { name: 'Done' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(document.body).not.toHaveTextContent(PASSWORD);
    });

    it('cancelling the question sends nothing', async () => {
      const mock = manage([ME, AMINA], { used: 2, total: 3 }, { [RESET]: reply(201, { temporaryPassword: PASSWORD }) });
      renderScreen();
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Reset password for Amina Wanjiru' }));
      const confirm = await screen.findByRole('dialog', { name: 'Reset the password for Amina Wanjiru?' });
      await u.click(within(confirm).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(callsTo(mock, RESET)).toHaveLength(0);
    });

    it('shows a refusal as an error', async () => {
      manage([ME, AMINA], { used: 2, total: 3 }, { [RESET]: reply(409, { code: 'CANNOT_RESET_OWN_PASSWORD' }) });
      renderScreen();
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Reset password for Amina Wanjiru' }));
      const confirm = await screen.findByRole('dialog', { name: 'Reset the password for Amina Wanjiru?' });
      await u.click(within(confirm).getByRole('button', { name: 'Reset password' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.CANNOT_RESET_OWN_PASSWORD);
    });

    it('offers a STORES_MANAGER no reset (view only)', async () => {
      stubApi({ '/auth/refresh': sessionAs('STORES_MANAGER'), '/projects': PROJECTS, [LIST]: list([ME, AMINA], { used: 2, total: 3 }) });
      renderScreen();
      expect(await screen.findByText('Amina Wanjiru')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Reset password/ })).not.toBeInTheDocument();
    });
  });

  describe('reset two-step sign-in (M14, O1, D-110)', () => {
    const MFA_RESET = `/users/${AMINA.id}/mfa/reset`;
    const AMINA_MFA = { ...AMINA, mfaEnrolled: true };
    const ME_MFA = { ...ME, mfaEnrolled: true };

    it('is offered only on another user whose two-step sign-in is on, never on one\'s own row', async () => {
      manage([ME_MFA, AMINA_MFA, { ...OTIENO, mfaEnrolled: false }], { used: 2, total: 3 });
      renderScreen();
      expect(await screen.findByRole('button', { name: 'Reset two-step sign-in for Amina Wanjiru' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reset two-step sign-in for Otieno Odhiambo' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reset two-step sign-in for Saif' })).not.toBeInTheDocument();
    });

    it('is not offered when the list does not say (an older server, or not MANAGEMENT\'s list)', async () => {
      manage([ME, AMINA], { used: 2, total: 3 });
      renderScreen();
      expect(await screen.findByRole('button', { name: 'Reset password for Amina Wanjiru' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /two-step/ })).not.toBeInTheDocument();
    });

    it('offers a STORES_MANAGER nothing', async () => {
      stubApi({ '/auth/refresh': sessionAs('STORES_MANAGER'), '/projects': PROJECTS, [LIST]: list([ME, AMINA_MFA], { used: 2, total: 3 }) });
      renderScreen();
      expect(await screen.findByText('Amina Wanjiru')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /two-step/ })).not.toBeInTheDocument();
    });

    it('asks first, then resets, says so and re-reads the list', async () => {
      let enrolled = true;
      const mock = manage([], { used: 2, total: 3 }, {
        [LIST]: () => list([ME, { ...AMINA, mfaEnrolled: enrolled }], { used: 2, total: 3 }),
        [MFA_RESET]: () => { enrolled = false; return reply(201, {}); },
      });
      renderScreen();
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Reset two-step sign-in for Amina Wanjiru' }));

      const confirm = await screen.findByRole('dialog', { name: 'Reset two-step sign-in for Amina Wanjiru?' });
      expect(confirm).toHaveTextContent('Their password does not change.');
      expect(callsTo(mock, MFA_RESET)).toHaveLength(0);
      await u.click(within(confirm).getByRole('button', { name: 'Reset two-step sign-in' }));

      expect(await screen.findByText(/Two-step sign-in was reset for/)).toHaveTextContent('Amina Wanjiru');
      expect(callsTo(mock, MFA_RESET)).toHaveLength(1);
      expect(callsTo(mock, MFA_RESET)[0]?.[1]?.method).toBe('POST');
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Reset two-step sign-in for Amina Wanjiru' })).not.toBeInTheDocument());
      expect(callsTo(mock, LIST).length).toBeGreaterThanOrEqual(2);
      // The button it was opened from is gone: focus is on the line that says it was done.
      await waitFor(() => expect(document.activeElement).toHaveTextContent(/Two-step sign-in was reset for/));
    });

    it('cancelling the question sends nothing', async () => {
      const mock = manage([ME, AMINA_MFA], { used: 2, total: 3 }, { [MFA_RESET]: reply(201, {}) });
      renderScreen();
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Reset two-step sign-in for Amina Wanjiru' }));
      const confirm = await screen.findByRole('dialog', { name: 'Reset two-step sign-in for Amina Wanjiru?' });
      await u.click(within(confirm).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(callsTo(mock, MFA_RESET)).toHaveLength(0);
    });

    it.each(['MFA_NOT_ENROLLED', 'CANNOT_RESET_OWN_MFA'] as const)('shows %s as an error', async (code) => {
      const mock = manage([ME, AMINA_MFA], { used: 2, total: 3 }, { [MFA_RESET]: reply(409, { code }) });
      renderScreen();
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Reset two-step sign-in for Amina Wanjiru' }));
      const confirm = await screen.findByRole('dialog', { name: 'Reset two-step sign-in for Amina Wanjiru?' });
      const before = callsTo(mock, LIST).length;
      await u.click(within(confirm).getByRole('button', { name: 'Reset two-step sign-in' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(enErrors[code]);
      // Already off: the row was out of date, so the list is read again.
      if (code === 'MFA_NOT_ENROLLED') {
        await waitFor(() => expect(callsTo(mock, LIST).length).toBe(before + 1));
        // The opener is gone with the re-read: focus is on the error.
        await waitFor(() => expect(document.activeElement).toHaveTextContent(enErrors.MFA_NOT_ENROLLED));
      }
    });
  });

  it('shows the error and a retry when the list cannot be loaded', async () => {
    let fail = true;
    stubApi({
      '/auth/refresh': sessionAs('MANAGEMENT'),
      '/projects': PROJECTS,
      [LIST]: () => (fail ? reply(500, { code: 'INTERNAL' }) : list([ME], { used: 1, total: 3 })),
    });
    renderScreen();
    expect(await screen.findByRole('alert')).toHaveTextContent(enErrors.INTERNAL);
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('1 of 3 seats used')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  describe('in Arabic', () => {
    beforeEach(async () => { await setLocale('ar'); });

    it('renders in Arabic with dir=rtl', async () => {
      manage([ME, AMINA], { used: 2, total: 3 });
      renderScreen();
      expect(await screen.findByRole('heading', { name: 'المستخدمون', level: 1 })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'إضافة مستخدم' })).toBeInTheDocument();
      expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    });

    it('T-09e: tells a STORES_MANAGER the screen is view only, in Arabic', async () => {
      stubApi({ '/auth/refresh': sessionAs('STORES_MANAGER'), '/projects': PROJECTS, [LIST]: list([ME, AMINA], { used: 2, total: 3 }) });
      renderScreen();
      expect(await screen.findByRole('note')).toHaveTextContent('للعرض فقط. الإدارة وحدها تضيف المستخدمين وتعدّلهم وتعطّلهم.');
    });

    it('shows the seat counter with Western digits in Arabic', async () => {
      manage([ME, AMINA], { used: 2, total: 3 });
      renderScreen();
      const counter = await screen.findByText('2 من 3 مقاعد مستخدمة');
      expect(counter.textContent).not.toMatch(/[٠-٩۰-۹]/);
    });

    // Arabic has zero, singular, dual, few, many and other forms; the counter must read correctly for each.
    it.each([
      [1, '0 من مقعد واحد مستخدم'],
      [2, '0 من مقعدين مستخدمين'],
      [3, '0 من 3 مقاعد مستخدمة'],
      [11, '0 من 11 مقعداً مستخدماً'],
      [100, '0 من 100 مقعد مستخدم'],
    ])('uses the right plural form for %i seats', async (total, text) => {
      manage([], { used: 0, total });
      renderScreen();
      expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it('says in Arabic that the password will not be shown again', async () => {
      manage([ME], { used: 1, total: 3 }, {
        '/users': reply(201, { user: user('u9', 'Wanjiku Kamau'), temporaryPassword: PASSWORD, invited: false }),
      });
      renderScreen();
      const u = userEvent.setup();
      await fillNewUser(u, 'Wanjiku Kamau', { name: 'الاسم', email: 'البريد الإلكتروني' });
      await u.click(screen.getByRole('button', { name: 'إضافة مستخدم' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('لن تُعرض مرة أخرى');
      expect(within(dialog).getByText(PASSWORD)).toBeInTheDocument();
    });
  });
});
