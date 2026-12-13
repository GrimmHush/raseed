import { LOCAL_USER_PREFIX } from '../offline/localUserState';

/** What the picker lists for an item picked recently: enough to show it, not to enter a movement with. */
export interface RecentItem {
  id: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  unit: string;
}

/** How many recent items one user keeps per project. */
export const RECENT_LIMIT = 8;

/** Per user and per project: a shared phone never shows one storekeeper's items to another (cleared on sign-out). */
const keyFor = (userId: string, projectId: string) => `${LOCAL_USER_PREFIX.recent}${userId}.${projectId}`;

const isRecentItem = (value: unknown): value is RecentItem => {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const nullableText = (x: unknown) => x === null || typeof x === 'string';
  return typeof v.id === 'string' && typeof v.code === 'string' && nullableText(v.nameEn) && nullableText(v.nameAr) && typeof v.unit === 'string';
};

/**
 * The recent items in localStorage, newest first. A missing, unreadable or malformed entry reads as none:
 * a recent list is a convenience, never a reason for the picker to fail.
 */
function read(userId: string, projectId: string): RecentItem[] {
  try {
    const raw = localStorage.getItem(keyFor(userId, projectId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isRecentItem).slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

/** Puts `item` first, dropping an earlier entry for the same id and anything past RECENT_LIMIT. Storage errors are swallowed. */
function push(userId: string, projectId: string, item: RecentItem): void {
  const entry: RecentItem = { id: item.id, code: item.code, nameEn: item.nameEn, nameAr: item.nameAr, unit: item.unit };
  const next = [entry, ...read(userId, projectId).filter((r) => r.id !== item.id)].slice(0, RECENT_LIMIT);
  try {
    localStorage.setItem(keyFor(userId, projectId), JSON.stringify(next));
  } catch {
    // Full or blocked storage: the entry was saved; only the shortcut is lost.
  }
}

export const recentItems = { read, push };
