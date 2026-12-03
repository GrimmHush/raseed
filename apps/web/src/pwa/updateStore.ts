import { registerSW } from 'virtual:pwa-register';

/**
 * Service-worker update state (D-047). The worker is registered in `prompt` mode: a new version waits
 * until the user chooses Reload, and nothing ever reloads on its own.
 */
export interface UpdateState {
  needRefresh: boolean;
  offlineReady: boolean;
}

let state: UpdateState = { needRefresh: false, offlineReady: false };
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
  });
}

/** Activates the waiting worker and reloads the page. */
export function applyUpdate(): Promise<void> {
  return updateSW ? updateSW(true) : Promise.resolve();
}

export function dismissUpdate(): void {
  set({ needRefresh: false, offlineReady: false });
}

/** For tests. */
export function resetUpdateStore(): void {
  updateSW = null;
  state = { needRefresh: false, offlineReady: false };
  listeners.forEach((l) => l());
}
