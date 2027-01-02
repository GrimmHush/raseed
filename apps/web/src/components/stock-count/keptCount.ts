import { LOCAL_USER_PREFIX } from '../../offline/localUserState';

/** The number left in a count box while another app is in front, as the sheet needs it to go on (D-246). */
export interface KeptCount { countId: string; lineId: string; text: string; at: number; onPaper: boolean; version: number }

/** One per user: only one box has the focus. Wiped on sign-out with the rest of the user's local state. */
const keyFor = (userId: string) => `${LOCAL_USER_PREFIX.count}${userId}`;

function read(userId: string, countId: string): KeptCount | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyFor(userId)) ?? 'null') as Partial<KeptCount> | null;
    const whole = typeof kept?.lineId === 'string' && typeof kept.text === 'string' && typeof kept.at === 'number'
      && typeof kept.onPaper === 'boolean' && typeof kept.version === 'number';
    return whole && kept.countId === countId ? (kept as KeptCount) : null;
  } catch {
    return null;
  }
}

function write(userId: string, kept: KeptCount): void {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(kept));
  } catch {
    // Full or blocked storage: the number is still in its box while the page lives.
  }
}

function forget(userId: string): void {
  try {
    localStorage.removeItem(keyFor(userId));
  } catch {
    // Blocked storage holds nothing.
  }
}

export const keptCount = { read, write, forget };
