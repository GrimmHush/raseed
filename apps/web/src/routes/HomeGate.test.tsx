import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { HomeGate } from './HomeGate';

const session = {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
};

function mockAuth(over: Record<string, unknown>) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: null, loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(),
    ...over,
  } as unknown as ReturnType<typeof auth.useAuth>);
}

const renderGate = () => render(<MemoryRouter><HomeGate /></MemoryRouter>);
const HERO = "Know what's in every site store, right now.";

describe('HomeGate', () => {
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
