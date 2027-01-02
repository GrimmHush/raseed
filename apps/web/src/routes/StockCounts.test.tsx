import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StockCountSummary } from '@raseed/shared';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { countSession, countView } from '../test/stockCountFixtures';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { StockCounts } from './StockCounts';

const row = (over: Partial<StockCountSummary> = {}) => ({
  id: 'c1', project: { id: 'p1', name: 'Westlands' }, status: 'OPEN', note: null, startedBy: { id: 'u', name: 'Saif' },
  createdAt: '2026-12-20T22:30:00.000Z', closedAt: null, counted: 12, total: 80, ...over,
});
const page = (items: unknown[], nextCursor: string | null = null) => reply(200, { items, nextCursor });
const projects = reply(200, { projects: [{ id: 'p1', name: 'Westlands', status: 'ACTIVE' }, { id: 'p2', name: 'Old site', status: 'ARCHIVED' }] });

function SignedIn({ children }: { children: React.ReactNode }) {
  return useAuth().session ? <>{children}</> : null;
}

function open(role: string, handlers: Parameters<typeof stubApi>[0]) {
  const mock = stubApi({ '/auth/refresh': countSession(role), '/projects': projects, ...handlers });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/stock-counts']}>
        <SignedIn>
          <Routes>
            <Route path="/stock-counts" element={<StockCounts />} />
            <Route path="/stock-counts/:id" element={<p>the count</p>} />
          </Routes>
        </SignedIn>
      </MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('StockCounts', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists each count with its project, day, progress and state, and loads the next page', async () => {
    open('ACCOUNTANT', {
      '/stock-counts': page([row()], 'next'),
      '/stock-counts?cursor=next': page([row({ id: 'c2', status: 'POSTED', counted: 80 })]),
    });
    const first = await screen.findByRole('link', { name: /Westlands/ });
    expect(first).toHaveAttribute('href', '/stock-counts/c1');
    // 22:30 UTC is the next day in Nairobi.
    expect(first).toHaveTextContent('2026-12-21 · 12 of 80 counted');
    expect(first).toHaveTextContent('Open');
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Posted')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Westlands/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('says which stock count has counts that wait on this device, and how many', async () => {
    const draft = { text: '5', at: 1, onPaper: false, version: 0 };
    localStorage.setItem('raseed.count.u.c1.x', JSON.stringify({ drafts: { a: draft, b: draft }, sent: [] }));
    localStorage.setItem('raseed.count.u2.c2.x', JSON.stringify({ drafts: { a: draft }, sent: [] }));
    open('STOREKEEPER', { '/stock-counts': page([row(), row({ id: 'c2' })]) });
    const [first, second] = await screen.findAllByRole('link', { name: /Westlands/ });
    expect(first).toHaveTextContent('Not saved yet: 2');
    expect(second).not.toHaveTextContent('Not saved yet');
  });

  it('names counts that wait for a stock count out of reach, once every one in reach is read, and lets them be removed', async () => {
    const draft = { text: '5', at: 1, onPaper: false, version: 0 };
    for (const id of ['c1', 'c2', 'c3']) localStorage.setItem(`raseed.count.u.${id}.x`, JSON.stringify({ drafts: { a: draft, b: draft }, sent: [] }));
    open('STOREKEEPER', { '/stock-counts': page([row()], 'next'), '/stock-counts?cursor=next': page([row({ id: 'c2' })]) });
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }).then((more) => {
      expect(screen.queryByText(/cannot open now/)).toBeNull();
      return more;
    }));
    expect(await screen.findByText(/cannot open now: 2/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove them from this device' }));
    expect(screen.queryByText(/cannot open now/)).toBeNull();
    expect(Object.keys(localStorage).filter((key) => key.startsWith('raseed.count.')).sort()).toEqual(['raseed.count.u.c1.x', 'raseed.count.u.c2.x']);
  });

  it('a stock count that counts began to wait for after the list was read is not said to be out of reach', async () => {
    open('STORES_MANAGER', { '/stock-counts': page([row()]) });
    await screen.findByRole('link', { name: /Westlands/ });
    localStorage.setItem('raseed.count.u.new.x', JSON.stringify({ drafts: { a: { text: '5', at: 1, onPaper: false, version: 0 } }, sent: [] }));
    await userEvent.click(screen.getByRole('button', { name: 'Start a count' }));
    await screen.findByRole('dialog');
    expect(screen.queryByText(/cannot open now/)).toBeNull();
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT'])('%s is not offered a start', async (role) => {
    open(role, { '/stock-counts': page([]) });
    expect(await screen.findByTestId('empty-state')).toHaveTextContent('No stock counts yet.');
    expect(screen.queryByRole('button', { name: 'Start a count' })).toBeNull();
  });

  it('the stores manager starts one for an active project and lands on it', async () => {
    let posted: unknown;
    const mock = open('STORES_MANAGER', {
      '/stock-counts': (init) => {
        if (init.method !== 'POST') return page([]);
        posted = bodyOf([null, init]);
        return reply(201, countView());
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Start a count' }));
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Westlands' });
    expect(within(dialog).queryByRole('option', { name: 'Old site' })).toBeNull();
    const start = within(dialog).getByRole('button', { name: 'Start a count' });
    await userEvent.click(start);
    expect(dialog).toHaveTextContent('Choose a project.');
    expect(callsTo(mock, '/stock-counts').filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
    await userEvent.selectOptions(within(dialog).getByLabelText('Project'), 'p1');
    await userEvent.type(within(dialog).getByLabelText('Note (optional)'), ' End of year ');
    await userEvent.click(start);
    expect(await screen.findByText('the count')).toBeInTheDocument();
    expect(posted).toEqual({ projectId: 'p1', note: 'End of year' });
  });

  it('says that the project already has an open count', async () => {
    open('STORES_MANAGER', {
      '/stock-counts': (init) => (init.method === 'POST' ? reply(409, { code: 'STOCK_COUNT_ALREADY_OPEN', details: { projectId: 'p1' } }) : page([])),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Start a count' }));
    const dialog = screen.getByRole('dialog');
    await within(dialog).findByRole('option', { name: 'Westlands' });
    await userEvent.selectOptions(within(dialog).getByLabelText('Project'), 'p1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Start a count' }));
    expect(await within(dialog).findByText(/already has an open stock count/)).toBeInTheDocument();
  });
});
