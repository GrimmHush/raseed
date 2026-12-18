import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { ACTIVATION, type DashboardSetup, type RoleValue } from '@raseed/shared';
import { initI18n, setLocale } from '../i18n';
import { SETUP_DISMISS_PREFIX, SetupChecklist } from './SetupChecklist';

const NOTHING: DashboardSetup = { companySaved: false, projects: 0, users: 1, items: 0, firstReceipt: false, storekeeperMovements: 0 };
const ALL: DashboardSetup = { companySaved: true, projects: 1, users: 2, items: 1, firstReceipt: true, storekeeperMovements: ACTIVATION.movements };

function show(setup: DashboardSetup, role: RoleValue = 'MANAGEMENT', userId = 'u1') {
  return render(
    <MemoryRouter>
      <main><h1>Dashboard</h1><SetupChecklist setup={setup} role={role} userId={userId} /></main>
    </MemoryRouter>,
  );
}

const step = (key: string) => document.querySelector<HTMLElement>(`[data-step="${key}"]`)!;
const hrefs = (key: string) => within(step(key)).queryAllByRole('link').map((a) => a.getAttribute('href'));

describe('SetupChecklist (M18 Task 9, D-173)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });

  it('shows management every step, a link only where management may act (Q2)', () => {
    show({ ...NOTHING, projects: 1 });
    expect(screen.getByRole('heading', { level: 2, name: 'Get started' })).toBeInTheDocument();
    expect(hrefs('company')).toEqual(['/settings/company']);
    expect(hrefs('project')).toEqual(['/settings/projects']);
    expect(hrefs('team')).toEqual(['/settings/users']);
    // Items are the stores manager's to write: management reads the list only.
    expect(hrefs('items')).toEqual(['/items']);
    expect(step('items')).toHaveTextContent('Your stores manager adds the items.');
    // Movements are the storekeeper's and the stores manager's (App.tsx): plain text.
    expect(hrefs('receipt')).toEqual([]);
    expect(step('receipt')).toHaveTextContent('Your stores manager or a storekeeper records receipts.');
    expect(hrefs('storekeepers')).toEqual([]);
    expect(step('storekeepers')).toHaveTextContent(`Storekeepers record ${ACTIVATION.movements} movements`);
    expect(step('storekeepers')).toHaveTextContent('0 recorded so far');
  });

  it('shows the stores manager only the steps it can act on: the items and the first receipt (M21)', () => {
    show({ ...NOTHING, projects: 1 }, 'STORES_MANAGER');
    expect([...document.querySelectorAll<HTMLElement>('[data-step]')].map((el) => el.dataset.step)).toEqual(['items', 'receipt']);
    for (const key of ['company', 'project', 'team', 'storekeepers']) expect(step(key), key).toBeNull();
    expect(screen.queryByText(/Management/)).toBeNull();
    expect(hrefs('items')).toEqual(['/items/new', '/imports/guide']);
    expect(hrefs('receipt')).toEqual(['/movements/new']);
    // The count is of the steps shown, not of the six.
    expect(screen.getByTestId('setup-checklist')).toHaveTextContent('0 of 2 done');
  });

  it('counts only the stores manager\'s steps, and hides once those two are done whatever management still owes', () => {
    const view = show({ ...NOTHING, items: 1 }, 'STORES_MANAGER');
    expect(screen.getByTestId('setup-checklist')).toHaveTextContent('1 of 2 done');
    view.unmount();
    // Company, project, team and storekeeper steps are all undone: they are management's, not the stores manager's.
    const { container } = show({ ...NOTHING, items: 1, firstReceipt: true }, 'STORES_MANAGER');
    expect(container.querySelector('[data-testid="setup-checklist"]')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Get started' })).toBeNull();
  });

  it('shows management six steps and counts all six', () => {
    show({ ...NOTHING, items: 1 });
    expect(document.querySelectorAll('[data-step]')).toHaveLength(6);
    expect(screen.getByTestId('setup-checklist')).toHaveTextContent('1 of 6 done');
  });

  it('tells management who does a step it cannot, and asks for a project before the team (D-015)', () => {
    show(NOTHING);
    expect(hrefs('team')).toEqual([]);
    expect(step('team')).toHaveTextContent('Create a project first');
  });

  // Review M5: each step's rule on its own. Everything else done, only this fact flipped (and the reverse).
  const RULES: [string, Partial<DashboardSetup>, Partial<DashboardSetup>][] = [
    ['company', { companySaved: false }, { companySaved: true }],
    ['project', { projects: 0 }, { projects: 1 }],
    ['team', { users: 1 }, { users: 2 }],
    ['items', { items: 0 }, { items: 1 }],
    ['receipt', { firstReceipt: false }, { firstReceipt: true }],
    ['storekeepers', { storekeeperMovements: ACTIVATION.movements - 1 }, { storekeeperMovements: ACTIVATION.movements }],
  ];
  const doneSteps = () => [...document.querySelectorAll<HTMLElement>('[data-step]')].filter((el) => el.dataset.done === 'true').map((el) => el.dataset.step);
  it.each(RULES)('the %s step is done by its own fact alone', (key, undone, done) => {
    const all = RULES.map(([k]) => k);
    const a = show({ ...ALL, ...undone });
    expect(doneSteps()).toEqual(all.filter((k) => k !== key));
    a.unmount();
    const zero: DashboardSetup = { companySaved: false, projects: 0, users: 1, items: 0, firstReceipt: false, storekeeperMovements: ACTIVATION.movements - 1 };
    show({ ...zero, ...done });
    expect(doneSteps()).toEqual([key]);
  });

  it('says in text, not only by its icon, which steps are done, and counts them', () => {
    show({ ...NOTHING, companySaved: true, projects: 2, storekeeperMovements: 3 });
    expect(step('company').dataset.done).toBe('true');
    expect(step('company')).toHaveTextContent(/^Done: Check the company settings/);
    expect(step('items')).toHaveTextContent(/^To do: Add the items you stock/);
    expect(screen.getByTestId('setup-checklist')).toHaveTextContent('2 of 6 done');
    expect(step('storekeepers')).toHaveTextContent('3 recorded so far');
  });

  it('marks each step done from its own fact, and the storekeeper step only at the threshold', () => {
    show({ ...ALL, storekeeperMovements: ACTIVATION.movements - 1 });
    for (const key of ['company', 'project', 'team', 'items', 'receipt']) expect(step(key).dataset.done, key).toBe('true');
    expect(step('storekeepers').dataset.done).toBe('false');
    // One user (the founder alone) is not a team.
    const view = show({ ...ALL, users: 1 });
    expect(view.container.querySelector('[data-step="team"]')!.getAttribute('data-done')).toBe('false');
  });

  it('hides once every step is done', () => {
    const { container } = show(ALL);
    expect(container.querySelector('[data-testid="setup-checklist"]')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Get started' })).toBeNull();
  });

  it('dismisses for this user only, keeps it dismissed, and puts focus on the page heading', async () => {
    const view = show(NOTHING);
    await userEvent.click(screen.getByRole('button', { name: 'Hide this list' }));
    expect(screen.queryByTestId('setup-checklist')).toBeNull();
    expect(localStorage.getItem(`${SETUP_DISMISS_PREFIX}u1`)).toBe('1');
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    view.unmount();
    show(NOTHING);
    expect(screen.queryByTestId('setup-checklist')).toBeNull();
    show(NOTHING, 'STORES_MANAGER', 'u2');
    expect(screen.getByTestId('setup-checklist')).toBeInTheDocument();
  });

  it('renders the stores manager\'s two steps in Arabic, with one open (M21 final review C2)', async () => {
    await setLocale('ar');
    show({ ...NOTHING, items: 1 }, 'STORES_MANAGER');
    expect(screen.getByRole('heading', { level: 2, name: 'لنبدأ' })).toBeInTheDocument();
    expect([...document.querySelectorAll<HTMLElement>('[data-step]')].map((el) => el.dataset.step)).toEqual(['items', 'receipt']);
    expect(screen.getByTestId('setup-checklist')).toHaveTextContent('أُنجز 1 من 2');
    expect(step('items')).toHaveTextContent(/^تم: أضف الأصناف التي تخزّنها/);
    expect(step('receipt')).toHaveTextContent(/^لم يتم بعد: سجّل أول استلام/);
    expect(within(step('receipt')).getByRole('link', { name: 'تسجيل استلام' })).toHaveAttribute('href', '/movements/new');
    expect(screen.getByRole('button', { name: 'إخفاء هذه القائمة' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[٠-٩]/);
  });

  it('uses the Arabic plural forms for the storekeeper count, capped at the threshold', async () => {
    await setLocale('ar');
    const cases: [number, string][] = [
      [0, 'لم تُسجَّل أي حركة بعد'],
      [1, 'سُجّلت حركة واحدة حتى الآن'],
      [2, 'سُجّلت حركتان حتى الآن'],
      [3, 'سُجّلت 3 حركات حتى الآن'],
    ];
    for (const [n, text] of cases) {
      const view = show({ ...NOTHING, storekeeperMovements: n });
      expect(step('storekeepers'), String(n)).toHaveTextContent(text);
      expect(step('storekeepers')).toHaveTextContent(`يسجّل أمناء المخازن ${ACTIVATION.movements} حركات`);
      view.unmount();
    }
    // Above the threshold (an older API that did not cap): the step is done and shows the threshold.
    show({ ...NOTHING, storekeeperMovements: ACTIVATION.movements + 5 });
    expect(step('storekeepers').dataset.done).toBe('true');
    expect(step('storekeepers')).toHaveTextContent(`سُجّلت ${ACTIVATION.movements} حركات حتى الآن`);
  });
});
