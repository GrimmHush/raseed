import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { HomeGate } from './HomeGate';

const session = {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
};
const sessionAs = (role: string) => ({ ...session, user: { ...session.user, role, homeProjectId: 'p1' } });

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

/** The gate at /, and stand-ins for the two role landings (D-100), each saying where the router is. */
const renderAt = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomeGate />} />
        <Route path="/movements/new" element={<p>Record screen</p>} />
        <Route path="/reports" element={<p>Reports screen</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );

function mockAuth(over: Record<string, unknown>) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: null, loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(() => new Promise(() => {})), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    ...over,
  } as unknown as ReturnType<typeof auth.useAuth>);
  // The dashboard's useCompanyCurrency and useCompanyTimeZone read the real provider, which the useAuth spy does not reach (as Dashboard.test.tsx).
  vi.spyOn(auth, 'useCompanyCurrency').mockReturnValue('KES');
  vi.spyOn(auth, 'useCompanyTimeZone').mockReturnValue('Africa/Nairobi');
}

const renderGate = () => render(<MemoryRouter><HomeGate /></MemoryRouter>);
const HERO = "Know what's in every site store, right now.";

describe('HomeGate', () => {
  // The screen's chunk, loaded before the clock of a findBy starts: on a busy machine its first import alone outlasts it.
  beforeAll(async () => { await import('./Dashboard'); }, 30_000);
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows the splash, not the landing page, while restoring', () => {
    mockAuth({ restoring: true });
    renderGate();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: HERO })).not.toBeInTheDocument();
  });

  it('shows the dashboard to a signed-in user', async () => {
    mockAuth({ session });
    renderGate();
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: HERO })).not.toBeInTheDocument();
  });

  it('shows the dashboard frame to an offline snapshot session', async () => {
    mockAuth({ session, offline: true });
    renderGate();
    expect(await screen.findByRole('heading', { name: 'Needs a connection', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: HERO })).not.toBeInTheDocument();
  });

  // D-100: each role opens on the screen it works in.
  it('a storekeeper lands on /movements/new', async () => {
    mockAuth({ session: sessionAs('STOREKEEPER') });
    renderAt();
    expect(await screen.findByText('Record screen')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/movements/new');
  });

  it('a storekeeper offline lands on /movements/new too (an offlineOk screen)', async () => {
    mockAuth({ session: sessionAs('STOREKEEPER'), offline: true });
    renderAt();
    expect(await screen.findByText('Record screen')).toBeInTheDocument();
  });

  it('an accountant lands on /reports', async () => {
    mockAuth({ session: sessionAs('ACCOUNTANT') });
    renderAt();
    expect(await screen.findByText('Reports screen')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/reports');
  });

  it.each(['MANAGEMENT', 'STORES_MANAGER'])('management and the stores manager keep the dashboard (%s)', async (role) => {
    mockAuth({ session: sessionAs(role) });
    renderAt();
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
  });

  it('a storekeeper is not redirected while the session restores', () => {
    mockAuth({ session: sessionAs('STOREKEEPER'), restoring: true });
    renderAt();
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
  });

  it('shows the landing page when signed out', async () => {
    mockAuth({});
    renderGate();
    expect(await screen.findByRole('heading', { name: HERO, level: 1 })).toBeInTheDocument();
  });

  it('shows why a replaced session was signed out', async () => {
    mockAuth({ notice: 'SESSION_REPLACED' });
    renderGate();
    expect(await screen.findByRole('alert')).toHaveTextContent('This account was opened on another device.');
    expect(within(screen.getByRole('alert')).getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
  });
});
