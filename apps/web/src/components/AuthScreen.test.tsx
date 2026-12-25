import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n, setLocale } from '../i18n';
import * as auth from '../auth/AuthProvider';
import { AuthScreen } from './AuthScreen';
import { SupportDialog } from './LazySupportDialog';

describe('AuthScreen', () => {
  beforeEach(async () => {
    await SupportDialog.preload(); // as an idle browser has done
    await initI18n();
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: null, loading: false, restoring: false, offline: false, notice: null,
      signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(),
      authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    });
  });
  afterEach(() => vi.restoreAllMocks());

  // M18 Task 10 (D-167): a user who cannot sign in can still reach support.
  it('offers Help & support while signed out', () => {
    render(<MemoryRouter><AuthScreen title="Log in" footer={null}><form aria-label="Log in" /></AuthScreen></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Help & support' }));
    expect(screen.getByRole('dialog', { name: 'Help & support' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'info@raseedstock.com' })).toBeInTheDocument();
  });
});
