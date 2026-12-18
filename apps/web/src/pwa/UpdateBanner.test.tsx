import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateBanner } from '../components/UpdateBanner';
import { initI18n, setLocale } from '../i18n';
import { isUnloadWarningSuppressed, resetUnloadWarning, useDirtyForm } from './dirtyForm';
import { registerUpdates, requireUpdate, resetUpdateStore } from './updateStore';

const hooks = vi.hoisted(() => ({
  updateSW: vi.fn(async () => {}),
  options: {} as {
    onNeedRefresh?: () => void;
    onOfflineReady?: () => void;
    onRegisteredSW?: (url: string, r: { update: () => Promise<void> } | undefined) => void;
  },
  registrationUpdate: vi.fn(async () => {}),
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
    hooks.registrationUpdate.mockClear();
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

  describe('requireUpdate (M13-e, advisory)', () => {
    beforeEach(() => hooks.options.onRegisteredSW?.('/sw.js', { update: hooks.registrationUpdate }));

    it('shows the required text, checks for a new worker, and never reloads by itself', () => {
      render(<UpdateBanner />);
      act(() => requireUpdate());
      expect(screen.getByText('This version is out of date. Reload to update.')).toBeInTheDocument();
      expect(hooks.registrationUpdate).toHaveBeenCalledTimes(1);
      expect(hooks.updateSW).not.toHaveBeenCalled();
    });

    it('is requested once however often it is called', () => {
      render(<UpdateBanner />);
      act(() => {
        requireUpdate();
        requireUpdate();
      });
      expect(hooks.registrationUpdate).toHaveBeenCalledTimes(1);
    });

    it('still asks before reloading over a dirty form', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      render(
        <>
          <Dirty dirty />
          <UpdateBanner />
        </>,
      );
      act(() => requireUpdate());
      await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(hooks.updateSW).not.toHaveBeenCalled();
    });

    describe('Reload', () => {
      const reload = vi.fn();
      beforeEach(() => {
        reload.mockClear();
        resetUnloadWarning();
        vi.stubGlobal('location', { ...window.location, reload });
      });
      afterEach(() => vi.unstubAllGlobals());

      it('with no waiting worker, reloads the page once the dirty-form guard passes', async () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
        render(
          <>
            <Dirty dirty />
            <UpdateBanner />
          </>,
        );
        act(() => requireUpdate());
        await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(reload).toHaveBeenCalledTimes(1);
        expect(hooks.updateSW).not.toHaveBeenCalled();
        // The user confirmed once: the unsaved-changes beforeunload prompt must not ask a second time (M22 M1).
        expect(isUnloadWarningSuppressed()).toBe(true);
      });

      it('with no waiting worker and a dirty form, the guard blocks the reload', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(false);
        render(
          <>
            <Dirty dirty />
            <UpdateBanner />
          </>,
        );
        act(() => requireUpdate());
        await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
        expect(reload).not.toHaveBeenCalled();
        expect(isUnloadWarningSuppressed()).toBe(false);
      });

      it('with a waiting worker, still goes through updateSW(true) and does not reload directly', async () => {
        render(<UpdateBanner />);
        act(() => {
          requireUpdate();
          hooks.options.onNeedRefresh?.();
        });
        await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
        expect(hooks.updateSW).toHaveBeenCalledWith(true);
        expect(reload).not.toHaveBeenCalled();
      });
    });

    it('is in Arabic when the locale is Arabic', async () => {
      await setLocale('ar');
      render(<UpdateBanner />);
      act(() => requireUpdate());
      expect(screen.getByText('هذه النسخة قديمة. أعد التحميل للتحديث.')).toBeInTheDocument();
      await setLocale('en');
    });
  });
});
