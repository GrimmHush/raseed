import { useEffect } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { suppressUnloadWarning } from './dirtyForm';
import { resetUpdateHandshake, startUpdateResponder } from './updateHandshake';

/**
 * Service-worker update state (D-047). The worker is registered in `prompt` mode: on a signed-in screen a new
 * version waits until the user chooses Reload in the banner. The one exception (M21 Task 8): a signed-out page,
 * where no banner is mounted, applies it by itself when no form holds typed input and no other tab objects
 * (pwa/PublicPageUpdate.tsx, pwa/updateHandshake.ts).
 */
export interface UpdateState {
  needRefresh: boolean;
  offlineReady: boolean;
  /** M13-e: the API asked for a newer client. Advisory: the banner says so; nothing is refused. */
  required: boolean;
}

let state: UpdateState = { needRefresh: false, offlineReady: false, required: false };
let registration: { update: () => Promise<unknown> } | undefined;
let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
const listeners = new Set<() => void>();
/** How many UpdateBanners are mounted: a screen with one leaves the reload to the user (M21 Task 8). */
let bannerHosts = 0;

function set(next: Partial<UpdateState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function subscribeUpdate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readUpdate(): UpdateState {
  return state;
}

/** Called once from main.tsx. Also starts this tab's answer to another tab's "may I apply?" (updateHandshake.ts). */
export function registerUpdates(): void {
  startUpdateResponder(hasUpdateBanner);
  updateSW = registerSW({
    onNeedRefresh: () => set({ needRefresh: true }),
    onOfflineReady: () => set({ offlineReady: true }),
    onRegisteredSW: (_url, r) => {
      registration = r;
    },
  });
}

/**
 * Activates the waiting worker and reloads the page. The caller has already made sure no input is lost, or the user
 * confirmed losing it (UpdateBanner, PublicPageUpdate), so the reload raises no second, browser-level prompt.
 */
export function applyUpdate(): Promise<void> {
  if (!updateSW) return Promise.resolve();
  suppressUnloadWarning();
  return updateSW(true);
}

/**
 * M13-e: the API's minimum client level is above this client's. Shows the banner with the required text and
 * asks the browser to look for a new worker (which then arrives as needRefresh); the reload stays the user's
 * choice and the dirty-form guard still applies. Idempotent.
 */
export function requireUpdate(): void {
  if (state.required) return;
  set({ required: true });
  void Promise.resolve(registration?.update()).catch(() => {});
}

/** Called by UpdateBanner: while it is mounted, the update waits for the user's Reload. */
export function useUpdateBannerHost(): void {
  useEffect(() => {
    bannerHosts += 1;
    return () => {
      bannerHosts -= 1;
    };
  }, []);
}

export function hasUpdateBanner(): boolean {
  return bannerHosts > 0;
}

export function dismissUpdate(): void {
  set({ needRefresh: false, offlineReady: false, required: false });
}

/** For tests. */
export function resetUpdateStore(): void {
  resetUpdateHandshake();
  updateSW = null;
  registration = undefined;
  state = { needRefresh: false, offlineReady: false, required: false };
  listeners.forEach((l) => l());
}
