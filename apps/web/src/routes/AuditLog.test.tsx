import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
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

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({ '/auth/refresh': session(role), ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/settings/audit']}><AppRoutes /></MemoryRouter>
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
