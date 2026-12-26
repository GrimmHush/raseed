import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adoptDeviceTheme, chooseTheme, holdLight, readTheme, registerTheme, THEME_STORAGE_KEY } from './themeStore';

let deviceDark = false;
let changed: () => void = () => undefined;
const page = () => document.documentElement.dataset.theme ?? 'light';

describe('the theme (D-226)', () => {
  beforeEach(() => {
    localStorage.clear();
    deviceDark = false;
    vi.stubGlobal('matchMedia', () => ({ get matches() { return deviceDark; }, addEventListener: (_: string, listener: () => void) => { changed = listener; } }));
    registerTheme();
  });
  afterEach(() => { chooseTheme('light'); vi.unstubAllGlobals(); });

  it('is light for a visitor, whatever the device says, and follows the device once someone has signed in', () => {
    deviceDark = true;
    registerTheme();
    expect(page()).toBe('light');
    adoptDeviceTheme();
    expect(page()).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('auto');
    deviceDark = false;
    changed();
    expect(page()).toBe('light');
  });

  it('a choice holds against the device, and a sign-in does not undo it', () => {
    chooseTheme('dark');
    adoptDeviceTheme();
    changed();
    expect(readTheme()).toEqual({ choice: 'dark', dark: true });
    registerTheme();
    expect(page()).toBe('dark');
    deviceDark = true;
    chooseTheme('light');
    changed();
    expect(page()).toBe('light');
  });

  it('the front page is light while it is open', () => {
    chooseTheme('dark');
    const release = holdLight();
    expect(page()).toBe('light');
    expect(readTheme().choice).toBe('dark');
    release();
    expect(page()).toBe('dark');
  });
});
