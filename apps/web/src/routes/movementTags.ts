import { ProjectListKind } from '@raseed/shared';
import type { ProjectLists } from '../api/queries';
import { listedSpelling } from '../components/movement-fields/IssueFields';
import { LOCAL_USER_PREFIX } from '../offline/localUserState';

/** The tags an issue run keeps from one entry to the next: the place on site, not the flat or the supervisor. */
export interface RememberedTags {
  block?: string;
  floor?: string;
  element?: string;
}

const FIELDS = [
  ['block', ProjectListKind.BLOCK],
  ['floor', ProjectListKind.FLOOR],
  ['element', ProjectListKind.ELEMENT],
] as const;

/** Per user and per project, under the prefix `clearLocalUserState` wipes on sign-out: a shared phone keeps nobody's habits. */
const keyFor = (userId: string, projectId: string) => `${LOCAL_USER_PREFIX.tags}${userId}.${projectId}`;

/**
 * The block, floor and element of this user's last issue in this project. A missing, unreadable or malformed entry
 * reads as none. With the project's lists, a remembered value the list no longer holds is dropped, and a listed one
 * comes back in the list's own spelling; a kind whose list is empty is free text, so its value is kept as stored.
 */
function read(userId: string, projectId: string, lists?: ProjectLists | null): RememberedTags {
  let stored: unknown;
  try {
    const raw = localStorage.getItem(keyFor(userId, projectId));
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    return {};
  }
  if (!stored || typeof stored !== 'object') return {};
  const out: RememberedTags = {};
  for (const [field, kind] of FIELDS) {
    const value = (stored as Record<string, unknown>)[field];
    if (typeof value !== 'string' || value.trim() === '') continue;
    const entries = lists?.[kind] ?? [];
    if (entries.length === 0) {
      out[field] = value;
      continue;
    }
    const listed = listedSpelling(entries, value);
    if (listed !== undefined) out[field] = listed;
  }
  return out;
}

/** Stores the non-blank block, floor and element; a blank one is left out. Storage errors are swallowed. */
function write(userId: string, projectId: string, tags: RememberedTags): void {
  const out: RememberedTags = {};
  for (const [field] of FIELDS) {
    const value = tags[field]?.trim();
    if (value) out[field] = value;
  }
  try {
    localStorage.setItem(keyFor(userId, projectId), JSON.stringify(out));
  } catch {
    // Full or blocked storage: the entry was saved; only the shortcut is lost.
  }
}

export const movementTags = { read, write };
