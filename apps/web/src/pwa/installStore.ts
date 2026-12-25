/**
 * Installing the app (M13-g, D-217). The browser's `beforeinstallprompt` is captured early (main.tsx) and held; the
 * account menu offers Install while there is something to offer, and never in an installed app. iOS has no such event:
 * there the entry opens a how-to guide instead. Nothing on the page asks for it.
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export interface InstallState {
  canPrompt: boolean;
  /** Whether the account menu offers it: a captured prompt, or iOS, and not already installed. */
  available: boolean;
}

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
    deferred = null;
    notify();
  });
}

/** For tests. */
export function resetInstallStore(): void {
  deferred = null;
  snapshot = null;
  notify();
}
