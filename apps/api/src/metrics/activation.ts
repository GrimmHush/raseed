import { Prisma } from '@prisma/client';
import { ACTIVATION } from '@raseed/shared';

/**
 * M18 (ruling M18-b, D-170): the movements the metrics count. Not a VOID row, not written by an import, not a
 * correction's replacement and not written for an approved edit request. A voided original still counts (it was
 * recorded), and TRANSFER_OUT and TRANSFER_IN count. Days and roles are not part of it: see `activationMovementWhere`.
 *
 * `COUNTED_MOVEMENT_SQL` is the same four conditions for the rollup's set-based SQL (`jobs/metrics-rollup.ts`);
 * `activation.test.ts` keeps the two in step.
 */
export const COUNTED_MOVEMENT_WHERE = {
  type: { not: 'VOID' },
  importJobId: null,
  replacesMovementId: null,
  editRequestId: null,
} as const satisfies Prisma.MovementWhereInput;

/** `COUNTED_MOVEMENT_WHERE` as SQL over `movements` aliased `m`. */
export const COUNTED_MOVEMENT_SQL = Prisma.sql`m."type" <> 'VOID' AND m."importJobId" IS NULL AND m."replacesMovementId" IS NULL AND m."editRequestId" IS NULL`;

/** The end (exclusive) of a company's activation window: `ACTIVATION.windowHours` after its signup. */
export function activationWindowEnd(companyCreatedAt: Date): Date {
  return new Date(companyCreatedAt.getTime() + ACTIVATION.windowHours * 3_600_000);
}

/**
 * M18-b: the movements that count towards activation, the one definition (O2, Q3). A counted movement
 * (`COUNTED_MOVEMENT_WHERE`) whose `createdById` user's CURRENT role is STOREKEEPER (the company's storekeepers
 * together); `windowed`, its server `createdAt` is also in `[companyCreatedAt, companyCreatedAt + 72 h)`.
 *
 * The rollup job (`jobs/metrics-rollup.ts`) calls it windowed and latches `company_milestones.activatedAt` the first
 * time 10 are found, so a later role change cannot un-activate a company; the dashboard checklist calls it unwindowed
 * for progress. Each consequence of the definition (server time: an offline entry synced on day 4 misses the window;
 * current role: a storekeeper promoted before the job runs no longer counts) is a change here, and only here.
 */
export function activationMovementWhere(companyCreatedAt: Date, opts: { windowed: boolean }): Prisma.MovementWhereInput {
  return {
    ...COUNTED_MOVEMENT_WHERE,
    createdBy: { role: ACTIVATION.role },
    ...(opts.windowed ? { createdAt: { gte: companyCreatedAt, lt: activationWindowEnd(companyCreatedAt) } } : {}),
  };
}
