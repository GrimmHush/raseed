import { LOCAL_USER_PREFIX } from '../../offline/localUserState';

/** The number left in a count box while another app is in front, as the sheet needs it to go on (D-246). */
export interface KeptCount { lineId: string; text: string; at: number; onPaper: boolean; version: number }

/** One per user and count: only one box has the focus. Wiped on sign-out with the rest of the user's local state. */
const keyFor = (userId: string, countId: string) => `${LOCAL_USER_PREFIX.count}${userId}.${countId}`;

function read(userId: string, countId: string): KeptCount | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyFor(userId, countId)) ?? 'null') as Partial<KeptCount> | null;
    const whole = typeof kept?.lineId === 'string' && typeof kept.text === 'string' && typeof kept.at === 'number'
      && typeof kept.onPaper === 'boolean' && typeof kept.version === 'number';
    return whole ? (kept as KeptCount) : null;
  } catch {
    return null;
  }
}

function write(userId: string, countId: string, kept: KeptCount): void {
  try {
    localStorage.setItem(keyFor(userId, countId), JSON.stringify(kept));
  } catch {
    // Full or blocked storage: the number is still in its box while the page lives.
  }
}

function forget(userId: string, countId: string): void {
  try {
    localStorage.removeItem(keyFor(userId, countId));
  } catch {
    // Blocked storage holds nothing.
  }
}

export const keptCount = { read, write, forget };
