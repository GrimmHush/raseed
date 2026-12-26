/**
 * Which urgent alerts this user has dismissed or read (D-223), as the opaque ids the server gives them. Kept at sign-out
 * like the other dismissals: a card that came back at every sign-in would not be dismissed.
 */
export const SEEN_ALERTS_PREFIX = 'raseed.seenAlerts.';

function readSeen(userId: string): readonly string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SEEN_ALERTS_PREFIX + userId) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** The ids among `current` that this user has not seen. */
export function unseenAlerts(userId: string, current: readonly string[]): string[] {
  const seen = new Set(readSeen(userId));
  return current.filter((id) => !seen.has(id));
}

function write(userId: string, ids: readonly string[]): void {
  try {
    localStorage.setItem(SEEN_ALERTS_PREFIX + userId, JSON.stringify(ids));
  } catch {
    // No storage: the card shows again next time.
  }
}

export function markAlertsSeen(userId: string, current: readonly string[]): void {
  // Added to what is there: another tab may have dismissed one this tab has not read yet.
  write(userId, [...new Set([...readSeen(userId), ...current])]);
}

/** With each new read of the alerts: forgets the seen ones that have cleared, so one that comes back is new again. */
export function forgetClearedAlerts(userId: string, current: readonly string[]): void {
  const seen = readSeen(userId);
  const kept = seen.filter((id) => current.includes(id));
  if (kept.length < seen.length) write(userId, kept);
}
