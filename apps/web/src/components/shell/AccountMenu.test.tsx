import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../../auth/AuthProvider';
import { initI18n, setLocale } from '../../i18n';
import { capture, resetInstallStore } from '../../pwa/installStore';
import { AccountMenu, initialsOf } from './AccountMenu';

describe('AccountMenu', () => {
  const onSupport = vi.fn();
  beforeEach(async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
    resetInstallStore();
    await initI18n();
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session: { user: { id: 'u1', name: 'Amina Noor', role: 'STORES_MANAGER' }, company: { name: 'Acme' } }, logout: vi.fn(), authedFetch: vi.fn(),
    } as unknown as ReturnType<typeof auth.useAuth>);
    render(<MemoryRouter><AccountMenu onSupport={onSupport} /><button type="button">Elsewhere</button></MemoryRouter>);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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

  it('offers Install app once the browser has a prompt, and shows it', async () => {
    await userEvent.click(button());
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
    const event = Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn(async () => {}), userChoice: new Promise<never>(() => {}) });
    act(() => capture(event));
    await userEvent.click(screen.getByRole('button', { name: 'Install app' }));
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(button()).toHaveFocus();
  });

  it('on an iPhone opens the how-to instead', async () => {
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1', standalone: false });
    act(() => resetInstallStore());
    await userEvent.click(button());
    await userEvent.click(screen.getByRole('button', { name: 'Install app' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Add to Home Screen');
  });

  it('takes initials from the first and last word, in any script', () => {
    expect(initialsOf('Amina Noor')).toBe('AN');
    expect(initialsOf('joseph')).toBe('J');
    expect(initialsOf('سيف الدين عادل')).toBe('سع');
    expect(initialsOf('  ')).toBe('');
  });
});
