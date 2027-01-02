import { ProjectStatus, type BillingIntervalValue, type PaddleChangeInput, type PlanIdValue } from '@raseed/shared';
import { Prisma } from '@prisma/client';
import type { TenantDb } from '../tenancy/tenant.extension';
import type { PaddlePurchase } from './paddle-purchase';
import { PADDLE } from './providers/paddle-events';

/** What a company has, or will have from its next payment, with its extra seats by ACTIVE project. */
export interface Holding {
  planId: PlanIdValue;
  interval: BillingIntervalValue;
  extraProjects: number;
  seats: Readonly<Record<string, number>>;
}

/** `provider_subscriptions.nextChanges` (D-229): what the next payment changes, only where it differs from today. */
export interface NextChanges {
  planId?: PlanIdValue;
  extraProjects?: number;
  /** The extra seats a project then has, not how many are added. */
  seats?: Record<string, number>;
}

export interface StoredNext {
  nextInterval: BillingIntervalValue | null;
  nextChanges: NextChanges | null;
}

/** A change whose start is decided. */
export type TimedChange = PaddleChangeInput & { when?: 'NOW' | 'RENEWAL' };

export function purchaseFrom({ planId, interval, extraProjects, seats }: Holding): PaddlePurchase {
  return { planId, interval, extraProjects, extraSeats: Object.values(seats).reduce((sum, n) => sum + n, 0) };
}

/** What the company has from its next payment. A project archived meanwhile has no seats left to change. */
export function nextOf(now: Holding, { nextInterval, nextChanges }: StoredNext): Holding {
  return {
    planId: nextChanges?.planId ?? now.planId,
    interval: nextInterval ?? now.interval,
    extraProjects: nextChanges?.extraProjects ?? now.extraProjects,
    seats: Object.fromEntries(Object.entries(now.seats).map(([id, own]) => [id, nextChanges?.seats?.[id] ?? own])),
  };
}

/** The other way round: what must be stored for `next` to follow `now`. */
export function storedNext(now: Holding, next: Holding): StoredNext {
  const seats = Object.fromEntries(Object.entries(next.seats).filter(([id, n]) => n !== (now.seats[id] ?? 0)));
  const changes: NextChanges = {
    ...(next.planId !== now.planId ? { planId: next.planId } : {}),
    ...(next.extraProjects !== now.extraProjects ? { extraProjects: next.extraProjects } : {}),
    ...(Object.keys(seats).length > 0 ? { seats } : {}),
  };
  return { nextInterval: next.interval === now.interval ? null : next.interval, nextChanges: Object.keys(changes).length > 0 ? changes : null };
}

export function sameHolding(a: Holding, b: Holding): boolean {
  const { nextInterval, nextChanges } = storedNext(a, b);
  return nextInterval === null && nextChanges === null;
}

/**
 * Where a change leads, today and from the next payment. What starts now is also there later; what starts later leaves
 * today as it is. More is added to both, so what was asked for before stays asked for.
 */
export function applyStep(now: Holding, next: Holding, change: TimedChange): { now: Holding; next: Holding } {
  const today = change.when !== 'RENEWAL';
  const seats = (of: Holding, projectId: string, by: number): Holding => ({ ...of, seats: { ...of.seats, [projectId]: (of.seats[projectId] ?? 0) + by } });
  const projects = (of: Holding, by: number): Holding => ({ ...of, extraProjects: of.extraProjects + by });
  switch (change.kind) {
    case 'PLAN':
      return {
        now: today ? { ...now, planId: change.planId } : now,
        // Up to today's number, not only the waiting one: turning back from a plan that covered them brings them back.
        next: { ...next, planId: change.planId, interval: change.interval ?? next.interval, extraProjects: Math.min(change.extraProjects ?? next.extraProjects, Math.max(now.extraProjects, next.extraProjects)) },
      };
    case 'EXTRA_SEATS':
      return { now: today ? seats(now, change.projectId, change.qty) : now, next: seats(next, change.projectId, change.qty) };
    case 'EXTRA_PROJECTS':
      return { now: today ? projects(now, change.qty) : now, next: projects(next, change.qty) };
    case 'FEWER_SEATS':
      return { now, next: seats(next, change.projectId, -change.qty) };
    case 'FEWER_PROJECTS':
      return { now, next: projects(next, -change.qty) };
    case 'KEEP':
      return { now, next: now };
  }
}

/**
 * `applyStep` for a change already accepted and sent to Paddle. Never below none: the project may have been archived and
 * restored without its extra seats meanwhile (D-238). A change being asked for goes below none instead, and is refused.
 */
export function applyAccepted(now: Holding, next: Holding, change: TimedChange): { now: Holding; next: Holding } {
  return applyStep(now, next, change.kind === 'FEWER_SEATS' ? { ...change, qty: Math.min(change.qty, Math.max(0, next.seats[change.projectId] ?? 0)) } : change);
}

/** The company's newest card subscription that is not over, if any. */
export function liveSubscription(db: TenantDb) {
  return db.providerSubscription.findFirst({
    where: { provider: PADDLE, status: { not: 'canceled' } },
    orderBy: { createdAt: 'desc' },
    select: { subscriptionId: true, status: true, cancelsAt: true, nextBilledAt: true, nextInterval: true, nextChanges: true },
  });
}

/** What the company has on the interval its paid period is on, and what it has from its next payment. */
export async function readHoldings(db: TenantDb, sub: { planId: string; interval: BillingIntervalValue; extraProjects: number }, stored?: { nextInterval: BillingIntervalValue | null; nextChanges: unknown } | null): Promise<{ now: Holding; next: Holding }> {
  const projects = await db.project.findMany({ where: { status: ProjectStatus.ACTIVE }, select: { id: true, extraSeats: true } });
  const now: Holding = { planId: sub.planId as PlanIdValue, interval: sub.interval, extraProjects: sub.extraProjects, seats: Object.fromEntries(projects.map((p) => [p.id, p.extraSeats])) };
  return { now, next: stored ? nextOf(now, { nextInterval: stored.nextInterval, nextChanges: stored.nextChanges as NextChanges | null }) : now };
}

/**
 * Whether what the company pays for changes at its next payment rather than at once: a card is charged then, so less can
 * wait until what is already paid for has been used (D-229).
 */
export async function changesAtRenewal(db: TenantDb): Promise<boolean> {
  const live = await liveSubscription(db);
  return live?.status === 'active' && live.cancelsAt === null;
}

/**
 * What the company is to have from its next payment, as every open request would leave it: the changes that wait, and those
 * with the one now being sent to Paddle, whose answer may be lost. Empty when nothing waits.
 */
export async function waitingHoldings(db: TenantDb): Promise<Holding[]> {
  const live = await db.providerSubscription.findFirst({
    where: { provider: PADDLE, status: { not: 'canceled' } },
    orderBy: { createdAt: 'desc' },
    select: { nextInterval: true, nextChanges: true, pendingChange: true },
  });
  const pending = (live?.pendingChange as { change?: TimedChange | { kind: 'LOWER' } } | null | undefined)?.change;
  const change = pending && pending.kind !== 'LOWER' ? pending : null;
  if (!live || (!live.nextChanges && !change)) return [];
  const sub = await db.subscription.findFirst({ select: { planId: true, interval: true, extraProjects: true } });
  if (!sub) return [];
  const { now, next } = await readHoldings(db, sub, live);
  return change ? [next, applyAccepted(now, next, change).next] : [next];
}

/**
 * Something was lowered at once (a payment is overdue, or a cancel is scheduled). What waits may not bring it back: a
 * waiting number that is not smaller still is forgotten, so the next payment follows the new one.
 */
export function withoutRaised(stored: NextChanges, lowered: { extraProjects?: number; seats?: Readonly<Record<string, number>> }): NextChanges | null {
  const { extraProjects, seats, ...rest } = stored;
  const keptSeats = Object.fromEntries(Object.entries(seats ?? {}).filter(([id, n]) => n < (lowered.seats?.[id] ?? Infinity)));
  const kept: NextChanges = {
    ...rest,
    ...(extraProjects !== undefined && extraProjects < (lowered.extraProjects ?? Infinity) ? { extraProjects } : {}),
    ...(Object.keys(keptSeats).length > 0 ? { seats: keptSeats } : {}),
  };
  return Object.keys(kept).length > 0 ? kept : null;
}

/** Writes `withoutRaised` for the company's card subscription, if anything waits there. Under the company lock. */
export async function lowerWaiting(db: TenantDb, lowered: Parameters<typeof withoutRaised>[1]): Promise<void> {
  const live = await liveSubscription(db);
  if (!live?.nextChanges) return;
  const kept = withoutRaised(live.nextChanges as NextChanges, lowered);
  await db.providerSubscription.updateMany({ where: { provider: PADDLE, subscriptionId: live.subscriptionId }, data: { nextChanges: kept ? (kept as Prisma.InputJsonObject) : Prisma.DbNull } });
}
