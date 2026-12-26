import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { markNewsSeen } from '../news/latestNews';
import { capture, markUsed, mayAskToInstall, resetInstallStore } from '../pwa/installStore';
import { resetUpdateStore } from '../pwa/updateStore';
import { InstallNotice } from './InstallNotice';

vi.mock('virtual:pwa-register', () => ({ registerSW: () => async () => {} }));

describe('InstallNotice (D-224)', () => {
  const on = (userAgent: string) => vi.stubGlobal('navigator', { ...navigator, userAgent, standalone: false });
  beforeEach(async () => {
    localStorage.clear();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
    resetInstallStore();
    resetUpdateStore();
    await initI18n();
    await setLocale('en');
    vi.spyOn(auth, 'useAuth').mockReturnValue({ session: { user: { id: 'u' }, company: { id: 'c' } } } as unknown as ReturnType<typeof auth.useAuth>);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("on Android calls the browser's prompt, and goes", async () => {
    on('Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile');
    const event = Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn(async () => {}), userChoice: new Promise<never>(() => {}) });
    capture(event);
    markUsed();
    render(<InstallNotice />);
    await userEvent.click(screen.getByRole('button', { name: 'Install app' }));
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('install-notice')).toBeNull();
  });

  it('on an iPhone opens the steps; Remind me later takes it away for a day, also on the next screen', async () => {
    on('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1');
    markUsed();
    const { unmount } = render(<InstallNotice />);
    await userEvent.click(screen.getByRole('button', { name: 'How to install' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Add to Home Screen');
    await userEvent.click(screen.getByRole('button', { name: 'Later' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remind me later' }));
    expect(screen.queryByTestId('install-notice')).toBeNull();
    unmount();
    render(<InstallNotice />);
    expect(screen.queryByTestId('install-notice')).toBeNull();
    expect(mayAskToInstall(Date.now() + 24 * 60 * 60 * 1000)).toBe(true);
  });

  it("Don't show again is for good", async () => {
    on('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1');
    markUsed();
    render(<InstallNotice />);
    await userEvent.click(screen.getByRole('button', { name: "Don't show again" }));
    expect(screen.queryByTestId('install-notice')).toBeNull();
    expect(mayAskToInstall(Date.now() + 400 * 24 * 60 * 60 * 1000)).toBe(false);
  });

  it('waits while something new is announced: one card at a time', () => {
    on('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1');
    markUsed();
    localStorage.setItem('raseed.tourSeen.u', '1');
    const { unmount } = render(<InstallNotice />);
    expect(screen.queryByTestId('install-notice')).toBeNull();
    unmount();
    markNewsSeen('u');
    render(<InstallNotice />);
    expect(screen.getByTestId('install-notice')).toBeInTheDocument();
  });

  it("on an iPhone, \"I've added it\" is the end of it", async () => {
    on('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1');
    markUsed();
    render(<InstallNotice />);
    await userEvent.click(screen.getByRole('button', { name: 'How to install' }));
    await userEvent.click(screen.getByRole('button', { name: "I've added it" }));
    expect(screen.queryByTestId('install-notice')).toBeNull();
    expect(mayAskToInstall(Date.now() + 400 * 24 * 60 * 60 * 1000)).toBe(false);
  });
});
