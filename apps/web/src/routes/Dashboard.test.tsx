import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { initI18n, setLocale } from '../i18n';
import * as auth from '../auth/AuthProvider';
import { Dashboard } from './Dashboard';

const session = {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'ar' as const, homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'ar', timezone: 'Africa/Nairobi' },
};

describe('Dashboard', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session, loading: false, restoring: false, notice: null,
      signup: vi.fn(), login: vi.fn(), logout: vi.fn(), authedFetch: vi.fn(), updateSessionCompany: vi.fn(),
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('greets the user by name in Arabic', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const greeting = (await screen.findByText('Saif', { selector: 'bdi' })).closest('p')!;
    expect(greeting).toHaveTextContent('مرحباً، Saif');
    // The Latin name is isolated so it cannot reorder the Arabic sentence around it.
    expect(greeting.querySelector('bdi')).toHaveTextContent('Saif');
  });

  it('shows the empty state rather than fake numbers', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('لا توجد بيانات بعد')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(4);
  });

  it('renders in English after switching', async () => {
    await setLocale('en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Nothing to show yet')).toBeInTheDocument();
  });

  it('shows the company name in the header', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('Nairobi Contractors Ltd')).toBeInTheDocument();
    expect(screen.getByText('Nairobi Contractors Ltd').tagName).toBe('BDI');
  });
});
