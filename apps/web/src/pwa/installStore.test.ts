import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capture, dismissInstallAsk, markUsed, mayAskToInstall, prompt, registerInstallCapture, readInstall, resetInstallStore } from './installStore';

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

  describe('the card that asks (D-224)', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const NOW = 1_800_000_000_000;
    const onAndroid = () => vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile', standalone: false });
    beforeEach(() => { onAndroid(); capture(fakeEvent()); });

    it('waits for a saved movement, or for a return to the app', () => {
      expect(mayAskToInstall(NOW)).toBe(false);
      expect(mayAskToInstall(NOW + 5 * 60 * 1000)).toBe(false);
      expect(mayAskToInstall(NOW + DAY)).toBe(true);
      markUsed();
      expect(mayAskToInstall(NOW + 5 * 60 * 1000)).toBe(true);
    });

    it.each([
      ['a phone is asked again after 48 hours', () => undefined, 2 * DAY],
      ['a computer after a week', () => vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140', maxTouchPoints: 0 }), 7 * DAY],
    ])('dismissed, %s, however often', (_name, on, wait) => {
      on();
      markUsed();
      let at = NOW;
      for (let times = 0; times < 3; times += 1) {
        expect(mayAskToInstall(at)).toBe(true);
        dismissInstallAsk(at);
        expect(mayAskToInstall(at + wait - 1000)).toBe(false);
        at += wait;
      }
    });

    it('never asks again once the app was installed', () => {
      registerInstallCapture();
      markUsed();
      window.dispatchEvent(new Event('appinstalled'));
      capture(fakeEvent());
      expect(mayAskToInstall(NOW + 400 * DAY)).toBe(false);
    });

    it("counts a refusal of the browser's own dialog as a dismissal", async () => {
      markUsed();
      const event = Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn(async () => {}), userChoice: Promise.resolve({ outcome: 'dismissed' as const }) });
      capture(event);
      await prompt();
      capture(fakeEvent());
      expect(mayAskToInstall()).toBe(false);
    });

  });
});
