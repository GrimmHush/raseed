/**
 * The install prompt (M13-g). The browser's `beforeinstallprompt` is captured early (main.tsx) and held; the banner
 * shows only after the first successful save or sync of this page load (`markEngaged`, in memory: a new load needs a
 * fresh one), never in an installed app, and not for 30 days after a dismissal (localStorage, per device, kept at
 * sign-out). iOS has no such event: there the banner opens a how-to guide instead.
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export interface InstallState {
  canPrompt: boolean;
  ios: boolean;
  visible: boolean;
}

const DISMISSED_KEY = 'raseed.installDismissedAt';
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

let deferred: BeforeInstallPromptEvent | null = null;
let engaged = false;
let snapshot: InstallState | null = null;
const listeners = new Set<() => void>();

function readDismissedAt(): number | null {
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    const at = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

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
  const ios = isIos();
  const dismissedAt = readDismissedAt();
  // Final review M6: a stamp in the future (the clock was set back since) is no dismissal; it would never expire.
  const age = dismissedAt === null ? Number.NaN : Date.now() - dismissedAt;
  const snoozed = age >= 0 && age < SNOOZE_MS;
  return { canPrompt, ios, visible: engaged && !snoozed && !isStandalone() && (canPrompt || ios) };
}

function notify() {
  listeners.forEach((l) => l());
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current state; the same object until a value changes (a snooze can end with no event, so it is recomputed). */
export function readInstall(): InstallState {
  const next = compute();
  if (!snapshot || snapshot.canPrompt !== next.canPrompt || snapshot.ios !== next.ios || snapshot.visible !== next.visible) snapshot = next;
  return snapshot;
}

export function capture(event: BeforeInstallPromptEvent): void {
  deferred = event;
  notify();
}

/** The first successful save or applied sync of this page load. Idempotent. */
export function markEngaged(): void {
  if (engaged) return;
  engaged = true;
  notify();
}

/** Forgets the engagement, for a session that ended (sign-out): the next user needs a save or sync of their own. */
export function clearEngaged(): void {
  if (!engaged) return;
  engaged = false;
  notify();
}

export function dismiss(now: number): void {
  try {
    localStorage.setItem(DISMISSED_KEY, String(now));
  } catch {
    // No storage: it then lasts until the page is reloaded, which needs a fresh engagement anyway.
    engaged = false;
  }
  notify();
}

/** Shows the browser's install dialog (once: the event is spent after it). A refusal is a dismissal. */
export async function prompt(): Promise<'accepted' | 'dismissed'> {
  const event = deferred;
  if (!event) return 'dismissed';
  deferred = null;
  notify();
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    if (outcome === 'dismissed') dismiss(Date.now());
    return outcome;
  } catch {
    dismiss(Date.now());
    return 'dismissed';
  }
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
  engaged = false;
  snapshot = null;
  notify();
}
