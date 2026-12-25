/**
 * Light, dark, or what the device says (M35, D-226). Kept per browser, like the language. Nothing is stored until someone
 * has signed in here, and until then every page is light: a visitor sees the website as it was designed.
 */
export const THEME_CHOICES = ['light', 'dark', 'auto'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
/** Also read by public/locale-boot.js, before the first paint; a test holds the two together. */
export const THEME_STORAGE_KEY = 'raseed.theme';
const DARK_DEVICE = '(prefers-color-scheme: dark)';

interface ThemeState {
  choice: ThemeChoice;
  dark: boolean;
}

let state: ThemeState = { choice: 'light', dark: false };
/** The front page, while it is open: always light. */
let heldLight = false;
const listeners = new Set<() => void>();

const device = (): MediaQueryList | null => (typeof window.matchMedia === 'function' ? window.matchMedia(DARK_DEVICE) : null);

function stored(): ThemeChoice | null {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_CHOICES.find((choice) => choice === value) ?? null;
  } catch {
    return null;
  }
}

function apply(choice: ThemeChoice): void {
  const dark = !heldLight && (choice === 'dark' || (choice === 'auto' && device()?.matches === true));
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  if (choice === state.choice && dark === state.dark) return;
  state = { choice, dark };
  listeners.forEach((listener) => listener());
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const readTheme = (): ThemeState => state;

export function chooseTheme(choice: ThemeChoice): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // No storage: the choice holds until the page is closed.
  }
  apply(choice);
}

/** Called once from main.tsx: what is stored, and the device's own switch while the choice is Auto. */
export function registerTheme(): void {
  apply(stored() ?? 'light');
  device()?.addEventListener?.('change', () => apply(state.choice));
  // Chosen in another tab.
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY) apply(stored() ?? 'light');
  });
}

/** A signed-in screen is open: from now on this browser follows its device, unless a choice was made. */
export function adoptDeviceTheme(): void {
  if (stored() === null && state.choice === 'light') chooseTheme('auto');
}

/** Keeps the page light until the returned function is called. */
export function holdLight(): () => void {
  heldLight = true;
  apply(state.choice);
  return () => {
    heldLight = false;
    apply(state.choice);
  };
}
