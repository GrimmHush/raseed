import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, callsToPath, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY, pinProcessTimeZone } from '../test/timeZone';

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, at: '2026-11-10T09:00:00.000Z', action: 'USER_CREATED', entity: 'User', entityId: 'e1',
  actor: { id: 'u1', name: 'Amina' }, before: null, after: { name: 'Zed' }, ip: null, deviceId: null, ...over,
});
const session = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: COMPANY_ZONE },
  });

function Where() {
  const { search } = useLocation();
  return <output data-testid="search">{search}</output>;
}

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}, entry = '/settings/audit') {
  const mock = stubApi({ '/auth/refresh': session(role), ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[entry]}><AppRoutes /><Where /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('Audit log', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('an empty log says what it records; filtered, it offers Clear filters', async () => {
    const none = reply(200, { rows: [], nextCursor: null });
    const mock = open('MANAGEMENT', { '/audit-logs': none, '/audit-logs?entity=Item': none });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('No audit entries match.');
    expect(empty).toHaveTextContent('Changes to items, movements, users and settings are recorded here as they happen.');
    expect(within(empty).queryByRole('button')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Entity'), { target: { value: 'Item' } });
    await waitFor(() => expect(screen.getByTestId('empty-state')).toHaveTextContent('Change or clear the filters to see more.'));
    await userEvent.click(within(screen.getByTestId('empty-state')).getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByLabelText('Entity')).toHaveValue('');
    // The cleared filter is asked for again, unfiltered.
    await waitFor(() => expect(String(callsTo(mock, '/audit-logs').at(-1)?.[0])).toMatch(/\/audit-logs$/));
  });

  it('non-management is redirected', async () => {
    const mock = open('STORES_MANAGER', {
      '/audit-logs': reply(200, { rows: [], nextCursor: null }),
      '/projects': reply(200, { projects: [] }),
    });
    // The redirect lands on the dashboard (a lazy chunk since M12): wait for it before asserting what is absent.
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Audit log', level: 1 })).not.toBeInTheDocument();
    expect(callsTo(mock, '/audit-logs')).toHaveLength(0);
  });

  it('rows render translated actions with an unknown code falling back to the raw code', async () => {
    open('MANAGEMENT', {
      '/audit-logs': reply(200, { rows: [row('a1'), row('a2', { action: 'FUTURE_THING', actor: null })], nextCursor: null }),
    });
    expect(await screen.findByText('User created')).toBeInTheDocument();
    expect(screen.getByText('FUTURE_THING')).toBeInTheDocument();
    expect(screen.getByText('System')).toBeInTheDocument();
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Show changes' })[0]!);
    expect(screen.getByText(/"name": "Zed"/)).toBeInTheDocument();
  });

  it('each row keeps table roles and labels its time, actor, action and entity', async () => {
    open('MANAGEMENT', { '/audit-logs': reply(200, { rows: [row('a1')], nextCursor: null }) });
    await screen.findByText('User created');
    const rows = screen.getAllByRole('row');
    const cells = within(rows[1]!).getAllByRole('cell');
    expect(cells.map((c) => c.getAttribute('data-label'))).toEqual(['Time:', 'Actor:', 'Action:', 'Entity:', null]);
    expect(cells[1]).toHaveTextContent(/^Amina$/);
    expect(cells[4]).toHaveClass('basis-full');
    expect(screen.getAllByRole('rowgroup')[0]).toHaveClass('sm:sticky');
  });

  it('the details toggle opens a row that spans the card', async () => {
    open('MANAGEMENT', { '/audit-logs': reply(200, { rows: [row('a1')], nextCursor: null }) });
    await screen.findByText('User created');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show changes' }));
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[2]!).getByRole('cell')).toHaveAttribute('colspan', '5');
    expect(screen.getByRole('button', { name: 'Hide changes' })).toHaveAttribute('aria-expanded', 'true');
  });

  it.each([
    ['en', 'System', 'Platform admin'],
    ['ar', 'النظام', 'مسؤول المنصة'],
  ] as const)('M7 (%s): a row with no user names the platform admin when after.platformAdminId is set, else the system', async (locale, system, admin) => {
    await setLocale(locale);
    open('MANAGEMENT', {
      '/audit-logs': reply(200, {
        rows: [
          row('clock', { action: 'SUBSCRIPTION_STATUS_CHANGED', actor: null, after: { status: 'GRACE', source: 'clock' } }),
          row('admin', { action: 'SETUP_FEE_RECORDED', actor: null, after: { platformAdminId: 'pa-1', amountKes: 20000 } }),
        ],
        nextCursor: null,
      }),
    });
    expect(await screen.findByText(admin)).toBeInTheDocument();
    expect(screen.getByText(system)).toBeInTheDocument();
  });

  it.each([
    ['en', 'Sign-in failed', 'Show changes', 'IP address', 'Device'],
    ['ar', 'فشل تسجيل الدخول', 'عرض التغييرات', 'عنوان IP', 'الجهاز'],
  ] as const)('D-109 (%s): a sign-in row shows its IP and device when opened', async (locale, label, show, ipLabel, deviceLabel) => {
    await setLocale(locale);
    open('MANAGEMENT', {
      '/audit-logs': reply(200, {
        rows: [row('f1', { action: 'USER_LOGIN_FAILED', actor: null, after: { reason: 'INVALID_CREDENTIALS', device: 'Chrome 120 · Windows' }, ip: '203.0.113.7', deviceId: 'dev-abc' })],
        nextCursor: null,
      }),
    });
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.queryByText('203.0.113.7')).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: show }));
    const details = screen.getByTestId('audit-origin-f1');
    expect(details).toHaveTextContent(ipLabel);
    expect(details).toHaveTextContent('203.0.113.7');
    expect(details).toHaveTextContent(deviceLabel);
    expect(details).toHaveTextContent('Chrome 120 · Windows');
    expect(details).toHaveTextContent('dev-abc');
  });

  it('D-109: a row with no IP or device shows no origin line', async () => {
    open('MANAGEMENT', { '/audit-logs': reply(200, { rows: [row('a1')], nextCursor: null }) });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Show changes' }));
    expect(screen.queryByTestId('audit-origin-a1')).not.toBeInTheDocument();
  });

  it('D-109: the action filter asks for one action, sign-in events included, and Clear filters resets it', async () => {
    const none = reply(200, { rows: [], nextCursor: null });
    const mock = open('MANAGEMENT', { '/audit-logs': none, '/audit-logs?action=USER_LOGIN_LOCKED': none });
    const select = await screen.findByLabelText('Action');
    expect(within(select).getByRole('option', { name: 'All actions' })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'Sign-in failed' })).toBeInTheDocument();
    // M14 (final review Minor 6): the two-step events sit next to the sign-in ones.
    for (const name of [
      'Sign-in code refused',
      'Recovery code used',
      'Two-step sign-in turned on',
      'Two-step sign-in turned off',
      'Two-step sign-in reset',
      'Recovery codes replaced',
      // O7 (D-130): the export trail.
      'Report exported',
      'Item card exported',
      'Import issue report downloaded',
      // M15 Task 16 (C20, D-131).
      'Invoice downloaded',
    ]) {
      expect(within(select).getByRole('option', { name })).toBeInTheDocument();
    }
    await userEvent.setup().selectOptions(select, 'USER_LOGIN_LOCKED');
    await waitFor(() => expect(callsTo(mock, '/audit-logs?action=USER_LOGIN_LOCKED')).toHaveLength(1));
    await userEvent.click(within(await screen.findByTestId('empty-state')).getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByLabelText('Action')).toHaveValue('');
  });

  it('Load more appends the next page', async () => {
    const mock = open('MANAGEMENT', {
      '/audit-logs?cursor=c1': reply(200, { rows: [row('a2', { action: 'USER_UPDATED' })], nextCursor: null }),
      '/audit-logs': reply(200, { rows: [row('a1')], nextCursor: 'c1' }),
    });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('User updated')).toBeInTheDocument();
    expect(screen.getByText('User created')).toBeInTheDocument();
    expect(callsTo(mock, '/audit-logs?cursor=c1')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('a slow answer for an old filter does not replace the new list', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const slow = {
      ok: true, status: 200, headers: new Headers(),
      json: async () => { await gate; return { rows: [row('old', { action: 'ITEM_CREATED' })], nextCursor: null }; },
    };
    open('MANAGEMENT', {
      '/audit-logs': slow as never,
      '/audit-logs?entity=Item': reply(200, { rows: [row('new', { action: 'ITEM_UPDATED' })], nextCursor: null }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Entity'));
    await user.paste('Item');
    expect(await screen.findByText('Item updated')).toBeInTheDocument();
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Item created')).not.toBeInTheDocument();
  });
});

describe('Audit log remembered filters and chips (M23)', () => {
  const STORE = 'raseed.filters.u.audit';
  const none = reply(200, { rows: [], nextCursor: null });
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('filters live in the address', async () => {
    open('MANAGEMENT', { '/audit-logs': none, '/audit-logs?entity=Item': none });
    fireEvent.change(await screen.findByLabelText('Entity'), { target: { value: 'Item' } });
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('?entity=Item'));
    expect(JSON.parse(localStorage.getItem(STORE)!)).toEqual({ entity: 'Item' });
  });

  /** Longer than the entity box's pause (300 ms), inside act: the commit it fires updates the screen. */
  const pause = () => act(() => new Promise<void>((r) => { setTimeout(r, 400); }));

  // M23 final review I2: the box keeps its own text and writes the address once per pause, not on every keystroke.
  it('typing keeps every character and the caret', async () => {
    open('MANAGEMENT', { '/audit-logs': none });
    const box = await screen.findByLabelText<HTMLInputElement>('Entity');
    await screen.findByTestId('empty-state');
    await userEvent.setup().type(box, 'Item');
    expect(box).toHaveValue('Item');
    expect(box.selectionStart).toBe(4);
    await pause();
    expect(box).toHaveValue('Item');
  });

  // Synchronous keystrokes, so a slow runner cannot open a pause between them: the count is exact.
  it('asks once per pause, never for a part-typed word', async () => {
    const mock = open('MANAGEMENT', { '/audit-logs': none });
    const box = await screen.findByLabelText('Entity');
    await screen.findByTestId('empty-state');
    for (const typed of ['I', 'It', 'Ite', 'Item']) fireEvent.change(box, { target: { value: typed } });
    // Still inside the pause: nothing written, nothing asked.
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
    await pause();
    expect(screen.getByTestId('search')).toHaveTextContent('?entity=Item');
    await waitFor(() => expect(callsTo(mock, '/audit-logs?entity=Item')).toHaveLength(1));
    expect(callsToPath(mock, '/audit-logs').map(([url]) => String(url).replace(/^.*\/audit-logs/, ''))).toEqual(['', '?entity=Item']);
  });

  it('a blur writes the address at once, and the pause does not write it again', async () => {
    const mock = open('MANAGEMENT', { '/audit-logs': none });
    const box = await screen.findByLabelText('Entity');
    await screen.findByTestId('empty-state');
    fireEvent.change(box, { target: { value: 'Item' } });
    fireEvent.blur(box);
    expect(screen.getByTestId('search')).toHaveTextContent('?entity=Item');
    await pause();
    expect(callsTo(mock, '/audit-logs?entity=Item')).toHaveLength(1);
  });

  it('a chip removal clears the box and drops a pause still running', async () => {
    open('MANAGEMENT', { '/audit-logs': none }, '/settings/audit?entity=Item');
    const box = await screen.findByLabelText('Entity');
    await screen.findByTestId('empty-state');
    expect(box).toHaveValue('Item');
    fireEvent.change(box, { target: { value: 'ItemX' } });
    fireEvent.click(screen.getByRole('button', { name: /Remove filter Entity: .*Item/ }));
    await waitFor(() => expect(box).toHaveValue(''));
    await pause();
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
    expect(box).toHaveValue('');
  });

  // Pressing Clear filters blurs the box first, which commits the typed text; the clear then follows in the same
  // tick. The box must end empty whether or not the address ever shows the typed text.
  it('Clear filters inside the pause empties the box and the address, and the text does not come back', async () => {
    open('MANAGEMENT', { '/audit-logs?action=USER_LOGIN_LOCKED': none, '/audit-logs': none }, '/settings/audit?action=USER_LOGIN_LOCKED');
    const box = await screen.findByLabelText('Entity');
    await screen.findByTestId('empty-state');
    fireEvent.change(box, { target: { value: 'Item' } });
    act(() => {
      fireEvent.blur(box);
      fireEvent.click(within(screen.getByTestId('empty-state')).getByRole('button', { name: 'Clear filters' }));
    });
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(/^$/));
    expect(box).toHaveValue('');
    await pause();
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
    expect(box).toHaveValue('');
  });

  it('restores the last entity and action, not the dates', async () => {
    localStorage.setItem(STORE, JSON.stringify({ entity: 'Item', action: 'USER_LOGIN_LOCKED', from: '2026-01-01', to: '2026-01-31' }));
    const url = '/audit-logs?entity=Item&action=USER_LOGIN_LOCKED';
    const mock = open('MANAGEMENT', { [url]: none });
    await screen.findByTestId('empty-state');
    expect(screen.getByLabelText('Entity')).toHaveValue('Item');
    expect(screen.getByLabelText('Action')).toHaveValue('USER_LOGIN_LOCKED');
    expect(screen.getByLabelText('From')).toHaveValue('');
    expect(callsTo(mock, url)).toHaveLength(1);
    expect(callsToPath(mock, '/audit-logs')).toHaveLength(1);
  });

  it('a chip removes its filter and the list is read again', async () => {
    const mock = open('MANAGEMENT', {
      '/audit-logs?entity=Item&action=USER_LOGIN_LOCKED': none,
      '/audit-logs?action=USER_LOGIN_LOCKED': reply(200, { rows: [row('a1')], nextCursor: null }),
    }, '/settings/audit?entity=Item&action=USER_LOGIN_LOCKED');
    await screen.findByTestId('empty-state');
    expect(screen.getByRole('button', { name: /Remove filter Action: .*Sign-in locked|Remove filter Action: .*locked/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Remove filter Entity: .*Item/ }));
    expect(await screen.findByText('User created')).toBeInTheDocument();
    expect(callsTo(mock, '/audit-logs?action=USER_LOGIN_LOCKED')).toHaveLength(1);
    expect(screen.getByLabelText('Entity')).toHaveValue('');
    expect(screen.getByTestId('search')).toHaveTextContent('?action=USER_LOGIN_LOCKED');
  });

  it('Clear filters clears the address and the stored record', async () => {
    localStorage.setItem(STORE, JSON.stringify({ entity: 'Item' }));
    open('MANAGEMENT', { '/audit-logs?entity=Item&from=2026-11-01': none, '/audit-logs': none });
    // Dates come from the address only.
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: '2026-11-01' } });
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('from=2026-11-01'));
    await userEvent.click(within(await screen.findByTestId('empty-state')).getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(/^$/));
    expect(localStorage.getItem(STORE)).toBeNull();
    expect(screen.getByLabelText('Entity')).toHaveValue('');
    expect(screen.getByLabelText('From')).toHaveValue('');
  });

  it('the dates use the presets, with All dates', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T09:00:00.000Z'));
    try {
      const mock = open('MANAGEMENT', { '/audit-logs': none });
      const preset = await screen.findByLabelText('Period');
      expect(preset).toHaveValue('all');
      expect(within(preset).getByRole('option', { name: 'All dates' })).toBeInTheDocument();
      fireEvent.change(preset, { target: { value: 'last7' } });
      await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('from=2026-11-14&to=2026-11-20'));
      expect(screen.getByLabelText('From')).toHaveValue('2026-11-14');
      await waitFor(() => expect(decodeURIComponent(String(callsToPath(mock, '/audit-logs').at(-1)?.[0]))).toContain('from=2026-11-13T21:00:00.000Z'));
      expect(screen.getByRole('button', { name: /Remove filter Period: .*2026-11-14.*2026-11-20/ })).toBeInTheDocument();
      fireEvent.change(preset, { target: { value: 'all' } });
      await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(/^$/));
      expect(screen.getByLabelText('To')).toHaveValue('');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Audit log dates (D-024)', () => {
  pinProcessTimeZone('UTC');
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it("dates a row in the company's zone", async () => {
    open('MANAGEMENT', { '/audit-logs': reply(200, { rows: [row('a1', { at: LATE })], nextCursor: null }) });
    expect(await screen.findByText(NAIROBI_DAY)).toBeInTheDocument();
    expect(screen.queryByText('2026-11-18')).not.toBeInTheDocument();
  });

  it("filters by the company's day: From 2026-11-19 starts at 21:00Z on the 18th", async () => {
    const mock = open('MANAGEMENT', { '/audit-logs': reply(200, { rows: [], nextCursor: null }) });
    const from = await screen.findByLabelText('From');
    await userEvent.setup().type(from, NAIROBI_DAY);
    await waitFor(() => {
      const urls = mock.mock.calls.map(([url]) => decodeURIComponent(String(url)));
      expect(urls.some((url) => url.includes('from=2026-11-18T21:00:00.000Z'))).toBe(true);
    });
  });
});
