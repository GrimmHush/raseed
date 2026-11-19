import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { ProjectLists } from './ProjectLists';

const P1 = '11111111-1111-4111-8111-111111111111';
const LISTS = `/projects/${P1}/lists`;

const westlands = {
  id: P1, name: 'Westlands Tower', status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false,
  requireApprovalOverPlan: false, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
};

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
  });

const lists = (over: Record<string, { id: string; value: string }[]> = {}) =>
  reply(200, { BLOCK: [{ id: 'b1', value: 'Block A' }], FLOOR: [], ELEMENT: [], ...over });

function renderScreen(handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({
    '/auth/refresh': sessionAs('STORES_MANAGER'),
    '/projects': reply(200, { projects: [westlands] }),
    [LISTS]: lists(),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[`/settings/projects/${P1}/lists`]}>
        <Routes><Route path="/settings/projects/:projectId/lists" element={<ProjectLists />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

const posts = (mock: ReturnType<typeof stubApi>) => callsTo(mock, LISTS).filter(([, init]) => init?.method === 'POST');
const section = (name: string) => screen.getByRole('region', { name });

describe('ProjectLists', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('shows the project and each kind with its values', async () => {
    renderScreen();
    expect(await screen.findByRole('heading', { name: /Westlands Tower/, level: 1 })).toBeInTheDocument();
    expect(await within(section('Blocks')).findByText('Block A')).toBeInTheDocument();
    expect(within(section('Floors')).getByText(/No values yet/)).toBeInTheDocument();
  });

  it('adds a value under its kind and re-reads the lists', async () => {
    const mock = renderScreen({ [LISTS]: (init) => (init.method === 'POST' ? reply(201, { id: 'f1', kind: 'FLOOR', value: 'Ground' }) : lists()) });
    const u = userEvent.setup();
    await u.type(await within(await screen.findByRole('region', { name: 'Floors' })).findByLabelText('New value'), 'Ground');
    await u.click(within(section('Floors')).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(posts(mock)).toHaveLength(1));
    expect(bodyOf(posts(mock)[0])).toEqual({ kind: 'FLOOR', value: 'Ground' });
    await waitFor(() => expect(callsTo(mock, LISTS).filter(([, i]) => !i?.method || i.method === 'GET').length).toBeGreaterThanOrEqual(2));
  });

  it('adding a duplicate in different case shows PROJECT_LIST_VALUE_TAKEN', async () => {
    const mock = renderScreen({
      [LISTS]: (init) => (init.method === 'POST' ? reply(409, { code: 'PROJECT_LIST_VALUE_TAKEN' }) : lists()),
    });
    const u = userEvent.setup();
    await u.type(await within(await screen.findByRole('region', { name: 'Blocks' })).findByLabelText('New value'), 'BLOCK a');
    await u.click(within(section('Blocks')).getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('That value is already in the list.')).toBeInTheDocument();
    expect(bodyOf(posts(mock)[0])).toEqual({ kind: 'BLOCK', value: 'BLOCK a' });
  });

  it('refuses a blank value without calling the server', async () => {
    const mock = renderScreen();
    const u = userEvent.setup();
    await u.click(await within(await screen.findByRole('region', { name: 'Blocks' })).findByRole('button', { name: 'Add' }));
    expect(posts(mock)).toHaveLength(0);
    expect(screen.getByText('Please check the highlighted fields.')).toBeInTheDocument();
  });

  it('removes a value', async () => {
    const mock = renderScreen({ [`${LISTS}/b1`]: reply(204) });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Remove Block A' }));
    await waitFor(() => expect(callsTo(mock, `${LISTS}/b1`).filter(([, i]) => i?.method === 'DELETE')).toHaveLength(1));
  });
});
