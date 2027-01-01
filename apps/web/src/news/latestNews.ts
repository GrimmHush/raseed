/** Telling users what is new (D-230): a card names the newest entry of What's new until they open it or dismiss it. */

/** The day of the newest entry worth a card. Change it with `news.message` in both languages; a small fix changes neither. */
export const LATEST_NEWS = '2027-01-01';
export const NEWS_SEEN_PREFIX = 'raseed.newsSeen.';

export function isNewsSeen(userId: string): boolean {
  try {
    return (localStorage.getItem(NEWS_SEEN_PREFIX + userId) ?? '') >= LATEST_NEWS;
  } catch {
    // No storage: it could not be remembered, so it is not shown on every screen.
    return true;
  }
}

export function markNewsSeen(userId: string): void {
  try {
    localStorage.setItem(NEWS_SEEN_PREFIX + userId, LATEST_NEWS);
  } catch {
    // As above.
  }
}
