/**
 * The localStorage key prefixes of state kept per signed-in user: the picker's recent items
 * (`raseed.recent.<userId>.<projectId>`), the entry form's remembered tags (`raseed.tags.`), a list screen's last
 * filters (`raseed.filters.<userId>.<screen>`, M23, so a shared phone keeps nothing of the last user's filters) and the number
 * left in a count box (`raseed.count.<userId>.<countId>`, D-246).
 */
export const LOCAL_USER_PREFIX = { recent: 'raseed.recent.', tags: 'raseed.tags.', filters: 'raseed.filters.', count: 'raseed.count.' } as const;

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

/**
 * M14 (O1, D-110): the MANAGEMENT "turn on two-step sign-in" reminder, dismissed per user for this long.
 * Deliberately NOT under LOCAL_USER_PREFIX: `clearLocalUserState` runs on every sign-out, and a reminder that came
 * back at each sign-in would not be "dismissed for 30 days". The key holds the user id and a time, nothing else
 * (the same kind of record as the subscription banner's per-company dismissal).
 */
export const MFA_NUDGE_PREFIX = 'raseed.mfaNudgeDismissed.';
export const MFA_NUDGE_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

/** True while this user's dismissal is younger than 30 days. A missing, unreadable or future value reads as not dismissed. */
export function isMfaNudgeDismissed(userId: string, now = Date.now()): boolean {
  try {
    const at = Number(localStorage.getItem(MFA_NUDGE_PREFIX + userId));
    return Number.isFinite(at) && at > 0 && at <= now && now - at < MFA_NUDGE_SNOOZE_MS;
  } catch {
    return false;
  }
}

/** Records the dismissal; storage errors are swallowed (the reminder then shows again next time). */
export function dismissMfaNudge(userId: string, now = Date.now()): void {
  try {
    localStorage.setItem(MFA_NUDGE_PREFIX + userId, String(now));
  } catch {
    // No storage: nothing to remember it in.
  }
}
