import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, at: '2026-11-10T09:00:00.000Z', action: 'USER_CREATED', entity: 'User', entityId: 'e1',
  actor: { id: 'u1', name: 'Amina' }, before: null, after: { name: 'Zed' }, ip: null, deviceId: null, ...over,
});
const session = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Co', defaultLocale: 'en' },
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

  it('non-management is redirected', async () => {
    const mock = open('STORES_MANAGER', {
      '/audit-logs': reply(200, { rows: [], nextCursor: null }),
      '/projects': reply(200, { projects: [] }),
    });
    // The redirect lands on the dashboard; give the route table time to settle before asserting what is absent.
    await new Promise((r) => setTimeout(r, 50));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Audit log', level: 1 })).not.toBeInTheDocument());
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
