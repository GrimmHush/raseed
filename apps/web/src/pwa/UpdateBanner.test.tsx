import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateBanner } from '../components/UpdateBanner';
import { initI18n, setLocale } from '../i18n';
import { useDirtyForm } from './dirtyForm';
import { registerUpdates, resetUpdateStore } from './updateStore';

const hooks = vi.hoisted(() => ({
  updateSW: vi.fn(async () => {}),
  options: {} as { onNeedRefresh?: () => void; onOfflineReady?: () => void },
}));
vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: typeof hooks.options) => {
    hooks.options = options;
    return hooks.updateSW;
  },
}));

function Dirty({ dirty }: { dirty: boolean }) {
  useDirtyForm(dirty);
  return null;
}

describe('UpdateBanner (D-047)', () => {
  beforeEach(async () => {
    await initI18n();
    await setLocale('en');
    hooks.updateSW.mockClear();
    resetUpdateStore();
    registerUpdates();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows nothing until a new version is waiting, then Reload calls updateSW(true)', async () => {
    render(<UpdateBanner />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => hooks.options.onNeedRefresh?.());
    expect(screen.getByText('New version available')).toBeInTheDocument();
    expect(hooks.updateSW).not.toHaveBeenCalled(); // never automatic
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(hooks.updateSW).toHaveBeenCalledWith(true);
  });

  it('is in Arabic when the locale is Arabic', async () => {
    await setLocale('ar');
    render(<UpdateBanner />);
    act(() => hooks.options.onNeedRefresh?.());
    expect(screen.getByRole('button', { name: 'إعادة التحميل' })).toBeInTheDocument();
    await setLocale('en');
  });

  it('asks before reloading over a dirty form, and stays put on cancel', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(
      <>
        <Dirty dirty />
        <UpdateBanner />
      </>,
    );
    act(() => hooks.options.onNeedRefresh?.());
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(hooks.updateSW).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(hooks.updateSW).toHaveBeenCalledWith(true);
  });

  it('does not ask when no form is dirty', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    render(<UpdateBanner />);
    act(() => hooks.options.onNeedRefresh?.());
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(confirm).not.toHaveBeenCalled();
    expect(hooks.updateSW).toHaveBeenCalledWith(true);
  });
});
