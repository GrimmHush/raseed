import { readStoredDeviceId, storeDeviceId } from '../offline/device';

/**
 * Stable per-install id. Sessions are device-bound (HANDOVER section 5). Not a secret.
 *
 * B5: the id lives in IndexedDB (`session` row `deviceId`), mirrored to localStorage under KEY. Either
 * copy restores the other; only when both are gone is a new id made (old queued commands then come
 * back as SYNC_WRONG_DEVICE sync issues, shown, never dropped). `resolveDeviceId` is the entry point;
 * `getDeviceId` is the localStorage layer it falls back to when IndexedDB is unavailable.
 */
const KEY = 'raseed.deviceId';

/** Held for the life of the tab when storage is blocked, so repeat logins keep one id. */
let tabFallback: string | null = null;

/** A v4 uuid; also the client command id of a queued entry (D-046). */
export function newId(): string {
  // randomUUID exists only in secure contexts; a dev server opened over plain
  // http on a LAN address (a phone on the site) has getRandomValues but not it.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  // RFC 9562 version 4 and variant bits, or the id is only uuid-shaped (zod 4's .uuid() refuses most such ids).
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(KEY);
    if (existing) return existing;
    const fresh = newId();
    localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    // Blocked storage: a per-tab id still works. It just means other tabs count
    // as other devices, which matches the single-device rule anyway.
    tabFallback ??= newId();
    return tabFallback;
  }
}

function readMirror(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function writeMirror(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Blocked storage: IndexedDB still holds the id.
  }
}

/**
 * The device id, reconciling the two stores. IndexedDB wins when they disagree, as the primary copy;
 * a localStorage-only id (every install before B5) is adopted, so existing sessions keep their device.
 */
export function resolveDeviceId(): Promise<string> {
  // Concurrent first calls (boot and the snapshot save, say) share one read, so they cannot each
  // mint a different id when both stores are empty.
  inflight ??= reconcile().finally(() => { inflight = null; });
  return inflight;
}

let inflight: Promise<string> | null = null;

async function reconcile(): Promise<string> {
  try {
    const stored = await readStoredDeviceId();
    if (stored) {
      if (readMirror() !== stored) writeMirror(stored);
      return stored;
    }
    const id = readMirror() ?? newId();
    await storeDeviceId(id);
    writeMirror(id);
    return id;
  } catch {
    // No IndexedDB (blocked, private mode in some browsers): the localStorage layer alone.
    return getDeviceId();
  }
}
