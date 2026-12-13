import { registerSW } from 'virtual:pwa-register';

/**
 * Service-worker update state (D-047). The worker is registered in `prompt` mode: a new version waits
 * until the user chooses Reload, and nothing ever reloads on its own.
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

/** Called once from main.tsx. */
export function registerUpdates(): void {
  updateSW = registerSW({
    onNeedRefresh: () => set({ needRefresh: true }),
    onOfflineReady: () => set({ offlineReady: true }),
    onRegisteredSW: (_url, r) => {
      registration = r;
    },
  });
}

/** Activates the waiting worker and reloads the page. */
export function applyUpdate(): Promise<void> {
  return updateSW ? updateSW(true) : Promise.resolve();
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

export function dismissUpdate(): void {
  set({ needRefresh: false, offlineReady: false, required: false });
}

/** For tests. */
export function resetUpdateStore(): void {
  updateSW = null;
  registration = undefined;
  state = { needRefresh: false, offlineReady: false, required: false };
  listeners.forEach((l) => l());
}
