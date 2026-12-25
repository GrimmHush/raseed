/**
 * Installing the app (M13-g, D-217, D-224). The browser's `beforeinstallprompt` is captured early (main.tsx) and held;
 * Help & support offers Install while there is something to offer, and never in an installed app. iOS has no such event:
 * there it opens a how-to guide instead. A card asks too (InstallNotice), once the app has been of use: after a
 * saved movement, or on coming back. Dismissed, it is back after 48 hours on a phone or tablet and after a week on a
 * computer (owner ruling); once the app is installed it never asks again.
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export interface InstallState {
  canPrompt: boolean;
  /** Whether Help & support offers it: a captured prompt, or iOS, and not already installed. */
  available: boolean;
}

const ASK_KEY = 'raseed.installAsk';
const HOUR_MS = 60 * 60 * 1000;
const PHONE_SNOOZE_MS = 48 * HOUR_MS;
const COMPUTER_SNOOZE_MS = 7 * 24 * HOUR_MS;
/** A later look than this is a return, not the first visit still going on. */
const RETURN_MS = HOUR_MS;

interface AskRecord {
  /** When the app was first used signed in on this device. */
  first: number;
  /** 0: never. */
  dismissedAt: number;
  /** Installed from here, so far as this browser can know. */
  installed: boolean;
}

let used = false;
let deferred: BeforeInstallPromptEvent | null = null;
let snapshot: InstallState | null = null;
const listeners = new Set<() => void>();

function isStandalone(): boolean {
  const media = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  return media || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports a Mac; a touch screen tells them apart.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function compute(): InstallState {
  const canPrompt = deferred !== null;
  return { canPrompt, available: !isStandalone() && (canPrompt || isIos()) };
}

function readAsk(): AskRecord | null {
  try {
    const stored = JSON.parse(localStorage.getItem(ASK_KEY) ?? 'null') as Partial<AskRecord> | null;
    if (!stored || typeof stored.first !== 'number') return null;
    return { first: stored.first, dismissedAt: Number(stored.dismissedAt) || 0, installed: stored.installed === true };
  } catch {
    return null;
  }
}

function writeAsk(record: AskRecord): void {
  try {
    localStorage.setItem(ASK_KEY, JSON.stringify(record));
  } catch {
    // No storage: this device is never seen to come back, and a dismissal lasts until the next load.
  }
}

/** A movement was saved: the app has been of use on this page load. */
export function markUsed(): void {
  used = true;
}

function isPhoneOrTablet(): boolean {
  // A large Android tablet calls itself a Linux computer; its main pointer is still a finger.
  return isIos() || /Android/i.test(navigator.userAgent) || (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
}

/**
 * Whether the card may ask now. Read as a screen opens, never while it is in use, so the card does not push a form down
 * under a tap. The first call on a device starts its clock.
 */
export function mayAskToInstall(now = Date.now()): boolean {
  const ask = readAsk();
  if (!ask) writeAsk({ first: now, dismissedAt: 0, installed: false });
  if (ask?.installed) return false;
  if (!used && (!ask || now - ask.first < RETURN_MS)) return false;
  // A dismissal dated in the future (the clock was set back) is no snooze: it would never end.
  const age = now - (ask?.dismissedAt ?? 0);
  if (age >= 0 && age < (isPhoneOrTablet() ? PHONE_SNOOZE_MS : COMPUTER_SNOOZE_MS)) return false;
  return compute().available;
}

export function dismissInstallAsk(now = Date.now()): void {
  writeAsk({ ...(readAsk() ?? { first: now, installed: false }), dismissedAt: now });
}

/** The app is on this device: the browser said so, or on iOS, where Safari cannot tell, its user did. */
export function markInstalled(): void {
  writeAsk({ ...(readAsk() ?? { first: Date.now(), dismissedAt: 0 }), installed: true });
}

function notify() {
  listeners.forEach((l) => l());
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current state; the same object until a value changes. */
export function readInstall(): InstallState {
  const next = compute();
  if (!snapshot || snapshot.canPrompt !== next.canPrompt || snapshot.available !== next.available) snapshot = next;
  return snapshot;
}

export function capture(event: BeforeInstallPromptEvent): void {
  deferred = event;
  notify();
}

/** Shows the browser's install dialog (once: the event is spent after it, and the browser sends another if it will ask again). */
export async function prompt(): Promise<void> {
  const event = deferred;
  if (!event) return;
  deferred = null;
  notify();
  // Refusing the browser's own question is a dismissal too: the card must not ask again on the next screen.
  void event.userChoice.then(({ outcome }) => { if (outcome === 'dismissed') dismissInstallAsk(); }, () => undefined);
  // A refusal is the user's answer, and so is a browser that will not show it.
  await event.prompt().catch(() => undefined);
}

/** Called once from main.tsx, before the first render: the event can fire before React mounts. */
export function registerInstallCapture(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    capture(event as BeforeInstallPromptEvent);
  });
  window.addEventListener('appinstalled', () => {
    markInstalled();
    deferred = null;
    notify();
  });
}

/** For tests. */
export function resetInstallStore(): void {
  used = false;
  deferred = null;
  snapshot = null;
  notify();
}
