import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../../auth/AuthProvider';
import { initI18n, setLocale } from '../../i18n';
import { AccountMenu, initialsOf } from './AccountMenu';

describe('AccountMenu', () => {
  const onSupport = vi.fn();
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: { user: { id: 'u1', name: 'Amina Noor', role: 'STORES_MANAGER' }, company: { name: 'Acme' } }, logout: vi.fn(), authedFetch: vi.fn(),
    } as unknown as ReturnType<typeof auth.useAuth>);
    render(<MemoryRouter><AccountMenu onSupport={onSupport} /><button type="button">Elsewhere</button></MemoryRouter>);
  });
  afterEach(() => vi.restoreAllMocks());

  const button = () => screen.getByRole('button', { name: /^Account/ });

  it('opens on who is signed in, their language, password and log out', async () => {
    expect(button()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Amina Noor')).toBeNull();
    await userEvent.click(button());
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Amina Noor')).toBeInTheDocument();
    expect(screen.getByText('Stores manager')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Switch to/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Password and sign-in' })).toHaveAttribute('href', '/account/password');
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
  });

  it('changes the appearance at the press (D-226)', async () => {
    await userEvent.click(button());
    await userEvent.click(within(screen.getByRole('radiogroup', { name: 'Appearance' })).getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    await userEvent.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it('says the company, and hands Help & support to the shell, closing itself', async () => {
    await userEvent.click(button());
    expect(screen.getByText('Acme')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Help & support' }));
    expect(onSupport).toHaveBeenCalledTimes(1);
    // The dialog returns the focus to what had it when it opened.
    expect(button()).toHaveFocus();
    expect(screen.queryByText('Amina Noor')).toBeNull();
  });

  it('closes on Escape with the focus back on its button', async () => {
    await userEvent.click(button());
    await userEvent.tab();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByText('Amina Noor')).toBeNull();
    expect(button()).toHaveFocus();
  });

  it('closes when the focus or a press goes elsewhere', async () => {
    await userEvent.click(button());
    await userEvent.click(screen.getByText('Elsewhere'));
    expect(screen.queryByText('Amina Noor')).toBeNull();
  });

  it('takes initials from the first and last word, in any script', () => {
    expect(initialsOf('Amina Noor')).toBe('AN');
    expect(initialsOf('joseph')).toBe('J');
    expect(initialsOf('سيف الدين عادل')).toBe('سع');
    expect(initialsOf('  ')).toBe('');
  });
});
