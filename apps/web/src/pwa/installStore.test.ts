import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capture, dismiss, markEngaged, prompt, readInstall, resetInstallStore } from './installStore';

const DAY = 24 * 60 * 60 * 1000;

function fakeEvent(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const promptFn = vi.fn(async () => {});
  return Object.assign(new Event('beforeinstallprompt'), { prompt: promptFn, userChoice: Promise.resolve({ outcome, platform: 'web' }) });
}

function stubStandalone(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query === '(display-mode: standalone)', media: query }));
}

describe('installStore (M13-g)', () => {
  beforeEach(() => {
    localStorage.clear();
    stubStandalone(false);
    resetInstallStore();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is not visible before the first engagement, even with the browser prompt captured', () => {
    capture(fakeEvent());
    expect(readInstall()).toEqual({ canPrompt: true, ios: false, visible: false });
  });

  it('is visible once captured and engaged', () => {
    capture(fakeEvent());
    markEngaged();
    expect(readInstall().visible).toBe(true);
  });

  it('is not visible with nothing to offer (no captured prompt, not iOS)', () => {
    markEngaged();
    expect(readInstall()).toEqual({ canPrompt: false, ios: false, visible: false });
  });

  it('hides for 30 days after a dismissal and shows again on day 31, per device in localStorage', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    capture(fakeEvent());
    markEngaged();
    dismiss(Date.now());
    expect(localStorage.getItem('raseed.installDismissedAt')).toBe(String(Date.now()));
    expect(readInstall().visible).toBe(false);
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z').getTime() + 29 * DAY);
    expect(readInstall().visible).toBe(false);
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z').getTime() + 31 * DAY);
    expect(readInstall().visible).toBe(true);
  });

  // Final review M6: a clock set back after the dismissal (or a corrupt value) must not hide the banner for good.
  it.each([
    ['a stamp in the future', () => String(Date.now() + DAY)],
    ['a stamp that is not a number', () => 'garbage'],
    ['an empty stamp', () => ''],
  ])('reads %s as no dismissal', (_name, stamp) => {
    capture(fakeEvent());
    markEngaged();
    localStorage.setItem('raseed.installDismissedAt', stamp());
    expect(readInstall().visible).toBe(true);
  });

  it('a dismissal survives a reload (it is read from localStorage), engagement does not', () => {
    capture(fakeEvent());
    markEngaged();
    dismiss(Date.now());
    resetInstallStore();
    capture(fakeEvent());
    markEngaged();
    expect(readInstall().visible).toBe(false);
    localStorage.clear();
    resetInstallStore();
    capture(fakeEvent());
    expect(readInstall().visible).toBe(false); // a new page load needs a fresh save or sync
  });

  it('is never visible in standalone mode (display-mode or navigator.standalone)', () => {
    capture(fakeEvent());
    markEngaged();
    stubStandalone(true);
    expect(readInstall().visible).toBe(false);
    stubStandalone(false);
    expect(readInstall().visible).toBe(true);
    vi.stubGlobal('navigator', { ...navigator, standalone: true });
    expect(readInstall().visible).toBe(false);
  });

  it('on iOS (not standalone) is visible after engagement without a captured prompt', () => {
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1', standalone: false });
    resetInstallStore();
    expect(readInstall().visible).toBe(false);
    markEngaged();
    expect(readInstall()).toEqual({ canPrompt: false, ios: true, visible: true });
  });

  it('prompt() calls the deferred prompt once and reports the choice; the event is spent afterwards', async () => {
    const event = fakeEvent('accepted');
    capture(event);
    markEngaged();
    await expect(prompt()).resolves.toBe('accepted');
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(readInstall().canPrompt).toBe(false);
    expect(readInstall().visible).toBe(false);
    await expect(prompt()).resolves.toBe('dismissed');
    expect(event.prompt).toHaveBeenCalledTimes(1);
  });

  it('a dismissed browser prompt counts as a dismissal', async () => {
    capture(fakeEvent('dismissed'));
    markEngaged();
    await expect(prompt()).resolves.toBe('dismissed');
    expect(localStorage.getItem('raseed.installDismissedAt')).not.toBeNull();
  });

  it('keeps one snapshot object while nothing changed', () => {
    capture(fakeEvent());
    expect(readInstall()).toBe(readInstall());
  });
});
