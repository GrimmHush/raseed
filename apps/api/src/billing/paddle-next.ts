import { ProjectStatus, type BillingIntervalValue, type PaddleChangeInput, type PlanIdValue } from '@raseed/shared';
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
      return { now: today ? { ...now, planId: change.planId } : now, next: { ...next, planId: change.planId, interval: change.interval ?? next.interval } };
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
