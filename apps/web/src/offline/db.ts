import Dexie, { type Table } from 'dexie';

/**
 * The phone's local store (D-046). IndexedDB through Dexie, one database per origin.
 *
 * Schema versions only ever go up: a new version keeps every table it does not name, so the outbox
 * survives an app update (Review Focus 5). Never delete or renumber a version once it has shipped.
 */

/**
 * A key/value row. `session` holds `snapshot`, `deviceId`, `storagePersisted`, `logoutPending` and
 * `referenceGeneration` (the reference cache's stale counter, D-046).
 */
export interface KeyValueRow<T = unknown> {
  key: string;
  value: T;
}

/** What names an entry's item on the sync page. */
export interface OutboxItem { code: string; nameEn: string | null; nameAr: string | null; unit: string }

/**
 * One queued entry (D-046, Amendment B7). Written by Task 4; `userName` is kept with every command so
 * "waiting for <name> to sign in" never needs the signed-out user's snapshot.
 */
export interface OutboxCommand {
  /** The client command uuid; reused when the same entry is retried online (D-044 idempotency). */
  id: string;
  type: string;
  payload: unknown;
  /** ISO instant the entry was queued. */
  createdAt: string;
  userId: string;
  userName: string;
  deviceId: string;
  /** The item as it read when the entry was made: the cache holds active items only, and may no longer hold this one. Never sent. */
  item?: OutboxItem;
  /** The same for an entry of several items (D-240), one a line, in the order of its lines. Never sent. */
  items?: OutboxItem[];
}

/**
 * A command the server refused (D-046 "sync issues"). The whole original command is kept (B3), so
 * Retry can send the same content under a new id with the original `occurredAt`, and Edit and retry
 * can prefill the form from it. Task 7 shows them.
 */
export interface SyncIssue {
  /** The refused command's id. */
  id: string;
  command: OutboxCommand;
  userId: string;
  code: string;
  details?: Record<string, unknown>;
  /** A VALIDATION_FAILED refusal's field errors, as the server sent them. */
  fields?: { path: string; code: string }[];
  /** ISO instant the refusal came back. */
  createdAt: string;
}

/** The version 1 schema as shipped. Exported so the upgrade test declares the same shape. */
export const SCHEMA_V1 = {
  session: 'key',
  reference: 'key',
  outbox: 'id, userId, createdAt',
  issues: 'id, userId, createdAt',
} as const;

export class RaseedDb extends Dexie {
  session!: Table<KeyValueRow, string>;
  /** The `GET /sync/reference` cache (D-045), replaced whole on each refresh. */
  reference!: Table<KeyValueRow, string>;
  outbox!: Table<OutboxCommand, string>;
  issues!: Table<SyncIssue, string>;

  constructor() {
    super('raseed');
    this.version(1).stores(SCHEMA_V1);
  }
}

export const db = new RaseedDb();
