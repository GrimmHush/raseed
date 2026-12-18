import { hasDirtyForm } from './dirtyForm';

/**
 * M21 Task 8, fix round 1: the cross-tab "may I apply?" check. Applying a waiting worker reloads every open tab of
 * the site (vite-plugin-pwa reloads each tab that saw it waiting on `controlling`, with no condition), so a signed-out
 * tab asks the others before its automatic apply. A tab that is or may be signed in, shows the update banner or holds
 * a dirty form answers "hold". No answer in time means apply; no BroadcastChannel means never apply automatically.
 *
 * Every tab answers: the responder starts with the worker registration (updateStore.registerUpdates, main.tsx), so a
 * platform-console tab answers too. Such a tab never reports itself signed out (only TenantApp does), so it always
 * holds: its operator session lives in memory and a reload would end it.
 */
const CHANNEL = 'raseed-update';
/** How long the asking tab waits for a "hold". Short: a tab that can answer answers at once. */
export const HANDSHAKE_WAIT_MS = 400;

type Message = { type: 'may-apply'; id: string; from: string } | { type: 'hold'; id: string };

const TAB_ID = Math.random().toString(36).slice(2);
let responder: BroadcastChannel | null = null;
/** False until TenantApp reports a settled signed-out session (PublicPageUpdate). */
let settledSignedOut = false;
/** Banner presence, read lazily to avoid an import cycle with updateStore. */
let bannerShown: () => boolean = () => false;

function openChannel(): BroadcastChannel | null {
  try {
    if (typeof BroadcastChannel !== 'function') return null;
    const channel = new BroadcastChannel(CHANNEL);
    // Node's channel (tests) would otherwise keep the process alive; browsers have no unref.
    (channel as unknown as { unref?: () => void }).unref?.();
    return channel;
  } catch {
    return null;
  }
}

/** Whether this tab objects to another tab applying the update. */
export function thisTabHolds(): boolean {
  return !settledSignedOut || bannerShown() || hasDirtyForm();
}

/** Called by PublicPageUpdate: true only while the session has settled signed out. */
export function reportSignedOut(signedOut: boolean): void {
  settledSignedOut = signedOut;
}

/** Starts this tab's answering side. Idempotent. */
export function startUpdateResponder(hasBanner: () => boolean): void {
  bannerShown = hasBanner;
  if (responder) return;
  responder = openChannel();
  if (!responder) return;
  const channel = responder;
  channel.onmessage = (event: MessageEvent<Message>) => {
    const message = event.data;
    if (message?.type !== 'may-apply' || message.from === TAB_ID || !thisTabHolds()) return;
    try {
      channel.postMessage({ type: 'hold', id: message.id } satisfies Message);
    } catch {
      // The asker hears nothing and applies; nothing better can be done from here.
    }
  };
}

/**
 * Asks every other tab. Resolves true when none said "hold" within HANDSHAKE_WAIT_MS, false on a "hold" or when the
 * browser has no BroadcastChannel (then another tab's input cannot be checked, so the update waits for the user).
 */
export function askOtherTabs(): Promise<boolean> {
  const channel = openChannel();
  if (!channel) return Promise.resolve(false);
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const finish = (mayApply: boolean) => {
      clearTimeout(timer);
      channel.close();
      resolve(mayApply);
    };
    const timer = setTimeout(() => finish(true), HANDSHAKE_WAIT_MS);
    channel.onmessage = (event: MessageEvent<Message>) => {
      if (event.data?.type === 'hold' && event.data.id === id) finish(false);
    };
    try {
      channel.postMessage({ type: 'may-apply', id, from: TAB_ID } satisfies Message);
    } catch {
      finish(false);
    }
  });
}

/** For tests. */
export function resetUpdateHandshake(): void {
  responder?.close();
  responder = null;
  settledSignedOut = false;
  bannerShown = () => false;
}
