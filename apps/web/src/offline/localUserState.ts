/**
 * The localStorage key prefixes of state kept per signed-in user: the picker's recent items
 * (`raseed.recent.<userId>.<projectId>`) and the entry form's remembered tags (`raseed.tags.`).
 */
export const LOCAL_USER_PREFIX = { recent: 'raseed.recent.', tags: 'raseed.tags.' } as const;

/**
 * Removes every key under LOCAL_USER_PREFIX, for every user. Called from `clearSessionData`, so sign-out,
 * a replaced session and an inactive account all leave nothing of the last user's habits on the phone.
 * Storage errors are swallowed: a sign-out must never fail on them.
 */
export function clearLocalUserState(): void {
  try {
    const prefixes = Object.values(LOCAL_USER_PREFIX);
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key !== null && prefixes.some((prefix) => key.startsWith(prefix))) doomed.push(key);
    }
    // Collected first: removing while walking the indexes would skip the key after each removal.
    doomed.forEach((key) => localStorage.removeItem(key));
  } catch {
    // No storage (private mode, blocked): there is nothing of ours to clear.
  }
}
