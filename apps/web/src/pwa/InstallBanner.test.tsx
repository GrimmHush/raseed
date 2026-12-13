import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstallBanner } from '../components/InstallBanner';
import { initI18n, setLocale } from '../i18n';
import { capture, markEngaged, resetInstallStore } from './installStore';
import { registerUpdates, resetUpdateStore } from './updateStore';

const hooks = vi.hoisted(() => ({ options: {} as { onNeedRefresh?: () => void } }));
vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: typeof hooks.options) => {
    hooks.options = options;
    return async () => {};
  },
}));

function fakeEvent(outcome: 'accepted' | 'dismissed' = 'accepted') {
  return Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn(async () => {}), userChoice: Promise.resolve({ outcome, platform: 'web' }) });
}

function ui(path = '/') {
  return (
    <MemoryRouter initialEntries={[path]}>
      <InstallBanner />
    </MemoryRouter>
  );
}

describe('InstallBanner (M13-g)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    localStorage.clear();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
    resetInstallStore();
    resetUpdateStore();
    registerUpdates();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows nothing until the first save or sync, then offers Install, which calls the deferred prompt once', async () => {
    const event = fakeEvent();
    capture(event);
    render(ui());
    expect(screen.queryByRole('status')).toBeNull();
    act(() => markEngaged());
    await userEvent.click(screen.getByRole('button', { name: 'Install' }));
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('wraps its buttons under the message on a narrow screen (final review M5)', () => {
    capture(fakeEvent());
    render(ui());
    act(() => markEngaged());
    expect(screen.getByRole('status')).toHaveClass('flex-wrap');
  });

  it('Not now hides it for good on this device', async () => {
    capture(fakeEvent());
    render(ui());
    act(() => markEngaged());
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(localStorage.getItem('raseed.installDismissedAt')).not.toBeNull();
  });

  it('on iOS the button opens the guide dialog with the two steps', async () => {
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1', standalone: false });
    resetInstallStore();
    render(ui());
    act(() => markEngaged());
    await userEvent.click(screen.getByRole('button', { name: 'How to install' }));
    const dialog = await screen.findByRole('dialog');
    // Final review M5: the dialog is not inside the live region, which would read it out as a status update.
    expect(screen.getByRole('status')).not.toContainElement(dialog);
    expect(dialog).toHaveTextContent('Share');
    expect(dialog).toHaveTextContent('Add to Home Screen');
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives way to the update banner while one is showing', () => {
    capture(fakeEvent());
    render(ui());
    act(() => markEngaged());
    expect(screen.getByRole('button', { name: 'Install' })).toBeInTheDocument();
    act(() => hooks.options.onNeedRefresh?.());
    expect(screen.queryByRole('button', { name: 'Install' })).toBeNull();
  });

  it('is never rendered on platform screens', () => {
    capture(fakeEvent());
    render(ui('/platform/tenants'));
    act(() => markEngaged());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('speaks Arabic', async () => {
    await setLocale('ar');
    capture(fakeEvent());
    render(ui());
    act(() => markEngaged());
    expect(screen.getByRole('button', { name: 'تثبيت' })).toBeInTheDocument();
    await setLocale('en');
  });
});
