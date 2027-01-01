import { dec, ERROR_CODES, SyncCommandType } from '@raseed/shared';
import { newId } from '../auth/deviceId';
import { db, type OutboxCommand, type OutboxItem, type SyncIssue } from './db';
import { cachedBalance, isReferenceStale, readReference, type CachedReference } from './reference';

/**
 * The outbox (D-046): entries recorded without a connection, queued per user in `createdAt` order
 * until the sync engine (sync.ts) sends them. Another user's entries on a shared phone are counted as
 * "waiting for <name>" and never sent; the name comes from the commands themselves (B7).
 */

// ---- change notifications -------------------------------------------------------------------

type Listener = () => void;
const listeners = new Set<Listener>();
const CHANNEL = 'raseed-outbox';
let channel: BroadcastChannel | null | undefined;

function getChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
    if (channel) channel.onmessage = () => { listeners.forEach((l) => l()); };
  } catch {
    channel = null;
  }
  return channel;
}

/** Called whenever this tab or another one changed the outbox or the issues. Returns the unsubscribe. */
export function onOutboxChange(listener: Listener): () => void {
  getChannel();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyOutboxChange(): void {
  listeners.forEach((l) => l());
  try {
    getChannel()?.postMessage('changed');
  } catch {
    // Another tab simply refreshes its counts later.
  }
}

// ---- the queue ------------------------------------------------------------------------------

export interface EnqueueInput {
  /** Reuse the id of a direct POST that failed with NETWORK, so a POST that did land is not doubled (D-046). */
  id?: string;
  type: string;
  payload: unknown;
  userId: string;
  userName: string;
  deviceId: string;
  item?: OutboxItem;
  items?: OutboxItem[];
}

/**
 * The `createdAt` of a new outbox row: now, or 1 ms after the latest queued row when the clock has
 * not moved past it (entries recorded within one millisecond, or a frozen clock), so the queue keeps
 * the order entries were recorded in. Call inside a rw transaction over `db.outbox`.
 */
async function nextCreatedAt(): Promise<string> {
  const last = await db.outbox.orderBy('createdAt').last();
  let at = Date.now();
  const lastAt = last ? Date.parse(last.createdAt) : Number.NaN;
  if (!Number.isNaN(lastAt) && at <= lastAt) at = lastAt + 1;
  return new Date(at).toISOString();
}

/**
 * Queues one entry. `createdAt` is made strictly later than every queued entry's, so entries recorded
 * within one millisecond (or under a frozen clock) still keep the order they were recorded in.
 */
export async function enqueueCommand(input: EnqueueInput): Promise<OutboxCommand> {
  const command = await db.transaction('rw', db.outbox, async () => {
    const row: OutboxCommand = {
      id: input.id ?? newId(),
      type: input.type,
      payload: input.payload,
      createdAt: await nextCreatedAt(),
      userId: input.userId,
      userName: input.userName,
      deviceId: input.deviceId,
      ...(input.item ? { item: input.item } : {}),
      ...(input.items ? { items: input.items } : {}),
    };
    await db.outbox.put(row);
    return row;
  });
  notifyOutboxChange();
  return command;
}

/** The user's queued entries, oldest first. These are the only ones that are synced or shown. */
export async function listMine(userId: string): Promise<OutboxCommand[]> {
  try {
    const rows = await db.outbox.where('userId').equals(userId).toArray();
    return rows.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  } catch {
    return [];
  }
}

/**
 * B3: while this is true every new submit must be queued, even online, so a direct POST never
 * overtakes an earlier entry. Entries stay in the outbox until the server has answered for them.
 * A store that cannot be read answers true: the outbox may hold entries, so the submit queues
 * (Fix round 1, T5) rather than risk a direct POST jumping the queue.
 */
export async function hasPending(userId: string): Promise<boolean> {
  try {
    return (await db.outbox.where('userId').equals(userId).count()) > 0;
  } catch {
    return true;
  }
}

export interface WaitingFor {
  userId: string;
  /** The name the newest of that user's entries was recorded under. */
  userName: string;
  count: number;
}

export interface OutboxCounts {
  /** The signed-in user's queued entries. */
  pending: number;
  /** The signed-in user's sync issues. */
  issues: number;
  /** Other users' queued entries on this phone, never sent with this session. */
  waitingFor: WaitingFor[];
}

export async function outboxCounts(userId: string): Promise<OutboxCounts> {
  try {
    const [all, issues] = await Promise.all([db.outbox.toArray(), db.issues.where('userId').equals(userId).count()]);
    let pending = 0;
    const others = new Map<string, WaitingFor & { latest: string }>();
    for (const row of all) {
      if (row.userId === userId) {
        pending += 1;
        continue;
      }
      const seen = others.get(row.userId);
      if (!seen) others.set(row.userId, { userId: row.userId, userName: row.userName, count: 1, latest: row.createdAt });
      else {
        seen.count += 1;
        if (row.createdAt > seen.latest) {
          seen.latest = row.createdAt;
          seen.userName = row.userName;
        }
      }
    }
    const waitingFor = [...others.values()].map(({ latest: _latest, ...w }) => w);
    return { pending, issues, waitingFor };
  } catch {
    return { pending: 0, issues: 0, waitingFor: [] };
  }
}

// ---- sync issues ----------------------------------------------------------------------------

export async function listIssues(userId: string): Promise<SyncIssue[]> {
  try {
    const rows = await db.issues.where('userId').equals(userId).toArray();
    return rows.sort((a, b) => (a.command.createdAt < b.command.createdAt ? -1 : 1));
  } catch {
    return [];
  }
}

/**
 * B3 Retry: the refused command's content queued again under a new id (the same id for a SYNC_STUCK issue, F-8), at the end of the queue,
 * `occurredAt` untouched. The issue goes in the same transaction. `deviceId` is this device's now, so a
 * SYNC_WRONG_DEVICE issue can be retried. Only `userId`'s own issue is retried; another's answers null.
 */
export async function retryIssue(issueId: string, deviceId: string, userId: string): Promise<OutboxCommand | null> {
  const command = await db.transaction('rw', db.outbox, db.issues, async () => {
    const issue = await db.issues.get(issueId);
    if (!issue || issue.userId !== userId) return null;
    // Ruling F-8: a head set aside after unanswered runs may be a POST that did land, so Retry keeps its id and the
    // server answers DUPLICATE for it. Every other refusal was answered, so it goes again under a new id.
    const id = issue.code === ERROR_CODES.SYNC_STUCK ? issue.command.id : newId();
    const row: OutboxCommand = { ...issue.command, id, createdAt: await nextCreatedAt(), deviceId };
    await db.outbox.put(row);
    await db.issues.delete(issueId);
    return row;
  });
  if (command) notifyOutboxChange();
  return command;
}

/** The sync issue an Edit and retry was replacing is gone: retried, discarded or edited already (another tab). */
export class IssueGoneError extends Error {
  constructor(readonly issueId: string) {
    super(`sync issue ${issueId} is no longer there`);
    this.name = 'IssueGoneError';
  }
}

/**
 * B3 Edit and retry: queues the edited entry under a new id and deletes the issue it replaces, in one
 * transaction. The issue is re-read inside it: if it is gone, or not this user's, nothing is queued and
 * `IssueGoneError` is thrown, so Retry in one tab and Edit and retry in another cannot both queue it.
 */
export async function enqueueReplacingIssue(issueId: string, input: EnqueueInput): Promise<OutboxCommand> {
  const command = await db.transaction('rw', db.outbox, db.issues, async () => {
    const issue = await db.issues.get(issueId);
    if (!issue || issue.userId !== input.userId) throw new IssueGoneError(issueId);
    const row: OutboxCommand = {
      id: input.id ?? newId(),
      type: input.type,
      payload: input.payload,
      createdAt: await nextCreatedAt(),
      userId: input.userId,
      userName: input.userName,
      deviceId: input.deviceId,
      ...(input.item ? { item: input.item } : {}),
      ...(input.items ? { items: input.items } : {}),
    };
    await db.outbox.put(row);
    await db.issues.delete(issueId);
    return row;
  });
  notifyOutboxChange();
  return command;
}

/** The user's sync issue `issueId`, or null when it is gone or another user's. */
export async function getIssue(userId: string, issueId: string): Promise<SyncIssue | null> {
  const issue = await db.issues.get(issueId);
  return issue && issue.userId === userId ? issue : null;
}

/** Only the user discards a refused entry (Global Constraints, "never drop"). */
export async function discardIssue(issueId: string, userId: string): Promise<void> {
  const removed = await db.transaction('rw', db.issues, async () => {
    const issue = await db.issues.get(issueId);
    if (!issue || issue.userId !== userId) return false;
    await db.issues.delete(issueId);
    return true;
  });
  if (removed) notifyOutboxChange();
}

// ---- the early balance check ----------------------------------------------------------------

/** One ledger movement a queued command will make: +1 inbound, -1 outbound. */
export interface CommandEffect {
  projectId: string;
  itemId: string;
  qty: string;
  sign: 1 | -1;
}

const INBOUND = new Set<string>([SyncCommandType.RECEIPT, SyncCommandType.RECEIPT_LINES, SyncCommandType.RETURN_FROM_SITE, SyncCommandType.OPENING_BALANCE]);
const OUTBOUND = new Set<string>([SyncCommandType.ISSUE, SyncCommandType.ISSUE_LINES, SyncCommandType.RETURN_TO_SUPPLIER]);

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const isQty = (v: string | null): v is string => v !== null && /^\d+(\.\d+)?$/.test(v.trim());

/**
 * What a queued command does to stock. The movement types carry their project, item and qty;
 * ADJUSTMENT goes by `payload.direction`. TRANSFER_RECEIVE carries only line ids, so its lines are
 * looked up in the cached incoming transfers; a transfer the cache does not hold counts for nothing.
 * RECEIPT_LINES and ISSUE_LINES (D-240) carry one project and an item and qty a line: one effect a line.
 */
export function commandEffects(command: Pick<OutboxCommand, 'type' | 'payload'>, reference: CachedReference | null): CommandEffect[] {
  const p = (command.payload ?? {}) as Record<string, unknown>;
  if (command.type === SyncCommandType.TRANSFER_RECEIVE) {
    const transfer = reference?.data.incomingTransfers.find((t) => t.id === p.transferId);
    if (!transfer || !Array.isArray(p.lines)) return [];
    const effects: CommandEffect[] = [];
    for (const line of p.lines as Record<string, unknown>[]) {
      const sent = transfer.lines.find((l) => l.id === line?.lineId);
      const qty = str(line?.receivedQty);
      if (sent && isQty(qty)) effects.push({ projectId: transfer.to.id, itemId: sent.item.id, qty, sign: 1 });
    }
    return effects;
  }
  const projectId = str(p.projectId);
  if (!projectId) return [];
  let sign: 1 | -1 | null = null;
  if (INBOUND.has(command.type)) sign = 1;
  else if (OUTBOUND.has(command.type)) sign = -1;
  else if (command.type === SyncCommandType.ADJUSTMENT) sign = p.direction === 'IN' ? 1 : p.direction === 'OUT' ? -1 : null;
  if (sign === null) return [];
  const effects: CommandEffect[] = [];
  for (const line of Array.isArray(p.lines) ? (p.lines as Record<string, unknown>[]) : [p]) {
    const itemId = str(line?.itemId);
    const qty = str(line?.qty);
    if (itemId && isQty(qty)) effects.push({ projectId, itemId, qty, sign });
  }
  return effects;
}

export type BalanceCheckStatus = 'ok' | 'warn' | 'block';

export interface BalanceCheck {
  /** ok: within the figure. warn: over it (or unknown) but the cache is missing or stale. block: over a fresh figure. */
  status: BalanceCheckStatus;
  /** Why it is not ok. */
  reason: 'NO_CACHE' | 'STALE' | 'INSUFFICIENT' | null;
  requested: string;
  /** The cached balance of the ledger; null with no cache. */
  cached: string | null;
  /** The user's queued outbound qty for the ledger. */
  queuedOut: string;
  /** The user's queued inbound qty for the ledger. */
  queuedIn: string;
  /** cached − queuedOut + queuedIn; null with no cache. */
  available: string | null;
  /** The cache's server instant; null with no cache. */
  asOf: string | null;
}

/**
 * D-046 early check before queuing an outbound entry, with B8's stale rule:
 *
 *   available = cached balance − queued outbound + queued inbound   (same project and item)
 *
 * Only the signed-in user's queue counts: another user's entries may never be sent. Over a fresh
 * cache (fetched within the hour by the device clock, and not marked stale by a sync since) it is `block`, with the online over-issue message; over a stale cache
 * it is `warn` ("will be checked when it syncs"); with no cache at all it is `warn`, never `block`.
 * The server stays authoritative either way.
 */
export async function earlyBalanceCheck(input: {
  userId: string;
  projectId: string;
  itemId: string;
  qty: string;
  now?: number;
}): Promise<BalanceCheck> {
  const [reference, mine] = await Promise.all([readReference(input.userId), listMine(input.userId)]);
  let out = dec(0);
  let inn = dec(0);
  for (const command of mine) {
    for (const e of commandEffects(command, reference)) {
      if (e.projectId !== input.projectId || e.itemId !== input.itemId) continue;
      if (e.sign < 0) out = out.plus(dec(e.qty));
      else inn = inn.plus(dec(e.qty));
    }
  }
  const base = { requested: input.qty, queuedOut: out.toString(), queuedIn: inn.toString() };
  if (!reference) return { ...base, status: 'warn', reason: 'NO_CACHE', cached: null, available: null, asOf: null };

  const cached = cachedBalance(reference, input.projectId, input.itemId);
  const available = dec(cached).minus(out).plus(inn);
  const figures = { ...base, cached, available: available.toString(), asOf: reference.asOf };
  const requested = input.qty.trim();
  if (!isQty(requested) || !dec(requested).greaterThan(available)) return { ...figures, status: 'ok', reason: null };
  return isReferenceStale(reference, input.now)
    ? { ...figures, status: 'warn', reason: 'STALE' }
    : { ...figures, status: 'block', reason: 'INSUFFICIENT' };
}
