/** Stable per-install id. Sessions are device-bound (HANDOVER section 5). Not a secret. */
const KEY = 'raseed.deviceId';

/** Held for the life of the tab when storage is blocked, so repeat logins keep one id. */
let tabFallback: string | null = null;

function newId(): string {
  // randomUUID exists only in secure contexts; a dev server opened over plain
  // http on a LAN address (a phone on the site) has getRandomValues but not it.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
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
