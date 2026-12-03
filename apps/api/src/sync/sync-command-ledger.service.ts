import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { SyncCommandTypeValue } from '@raseed/shared';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant, tenantStorage } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';

/**
 * The first key of the two-int advisory lock that serialises one command id within a company (B1).
 * Two-int keys never collide with one-bigint ones; the import commit uses class 4043 (D-043).
 */
export const SYNC_LOCK_CLASS = 4_044;

export type LedgerOutcome = { duplicate: true; resultId: string } | { duplicate: false; resultId: string };

/**
 * D-044, Amendment B1: the one idempotency path for an offline command, whether it arrives through
 * `POST /sync/commands` or (Task 1b) as an online endpoint's `clientCommandId`. Runs in the
 * CALLER's tenant transaction, so the `sync_commands` row commits with the command's effect or not
 * at all: "recorded" means "applied".
 */
@Injectable()
export class SyncCommandLedger {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lock, check, apply, insert:
   *  1. `pg_advisory_xact_lock(4044, hashtext(companyId:commandId))`, held to the end of the
   *     transaction, so a concurrent request with the same id waits here and then sees this one's row;
   *  2. a recorded id returns `{ duplicate: true, resultId }` with the original result, and `apply`
   *     does not run;
   *  3. otherwise `apply` runs with `clientCommandId` set in the tenant context, so every movement it
   *     writes carries the id (B2), and returns the movement or transfer id;
   *  4. the `sync_commands` row is inserted.
   * `apply` throwing writes nothing (the caller's transaction rolls back). A hash collision between
   * two ids only serialises them. Taken before any ledger lock: the order every caller shares.
   */
  async once(
    command: { id: string; type: SyncCommandTypeValue },
    apply: () => Promise<{ resultId: string }>,
  ): Promise<LedgerOutcome> {
    const tenant = currentTenant();
    const db = tenant.db;
    const key = `${tenant.companyId}:${command.id}`;
    await db.$executeRaw`SELECT pg_advisory_xact_lock(${SYNC_LOCK_CLASS}::int, hashtext(${key}))`;

    const recorded = await db.syncCommand.findFirst({ where: { id: command.id }, select: { resultId: true } });
    if (recorded) return { duplicate: true, resultId: recorded.resultId };

    const { resultId } = await tenantStorage.run({ ...tenant, clientCommandId: command.id }, apply);

    if (!tenant.deviceId) throw new Error('a synced command needs the session device id');
    await db.syncCommand.create({
      data: tenantCreate<Prisma.SyncCommandUncheckedCreateInput>({
        id: command.id,
        userId: tenant.userId,
        deviceId: tenant.deviceId,
        type: command.type,
        resultId,
      }),
      select: { id: true },
    });
    return { duplicate: false, resultId };
  }
}
