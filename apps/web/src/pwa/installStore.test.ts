import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capture, prompt, readInstall, resetInstallStore } from './installStore';

function fakeEvent() {
  const promptFn = vi.fn(async () => {});
  return Object.assign(new Event('beforeinstallprompt'), { prompt: promptFn, userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }) });
}

function stubStandalone(matches: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query === '(display-mode: standalone)', media: query }));
}

describe('installStore (M13-g, D-217)', () => {
  beforeEach(() => {
    localStorage.clear();
    stubStandalone(false);
    resetInstallStore();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('offers it once the browser has a prompt to show, and not before', () => {
    expect(readInstall()).toEqual({ canPrompt: false, available: false });
    capture(fakeEvent());
    expect(readInstall()).toEqual({ canPrompt: true, available: true });
  });

  it('never offers it in an installed app (display-mode or navigator.standalone)', () => {
    capture(fakeEvent());
    stubStandalone(true);
    expect(readInstall().available).toBe(false);
    stubStandalone(false);
    vi.stubGlobal('navigator', { ...navigator, standalone: true });
    expect(readInstall().available).toBe(false);
  });

  it('on iOS (not standalone) offers it without a captured prompt', () => {
    vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1', standalone: false });
    resetInstallStore();
    expect(readInstall()).toEqual({ canPrompt: false, available: true });
  });

  it('prompt() shows the browser dialog once; the event is spent afterwards', async () => {
    const event = fakeEvent();
    capture(event);
    await prompt();
    await prompt();
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(readInstall().available).toBe(false);
  });

  it('keeps one snapshot object while nothing changed', () => {
    capture(fakeEvent());
    expect(readInstall()).toBe(readInstall());
  });
});
