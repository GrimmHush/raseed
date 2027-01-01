import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ERROR_CODES, type SyncCommandTypeValue } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant, tenantStorage, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';

/**
 * The first key of the two-int advisory lock that serialises one command id within a company (B1).
 * Two-int keys never collide with one-bigint ones; the import commit uses class 4043 (D-043).
 */
export const SYNC_LOCK_CLASS = 4_044;

/**
 * What the ledger records: every offline command type, plus the online-only TRANSFER_DISPATCH (D-126) and
 * TRANSFER_RECEIVE_REST (D-239). The offline types (`SyncCommandType`, `syncCommandTypeSchema`) are unchanged, so `/sync/commands` still refuses them.
 */
export type LedgerCommandType = SyncCommandTypeValue | 'TRANSFER_DISPATCH' | 'TRANSFER_RECEIVE_REST';

export type LedgerOutcome = { duplicate: true; resultId: string } | { duplicate: false; resultId: string };

/** What an online endpoint answers (Task 1b): the result, and whether it is a replay (200, not 201). */
export interface OnlineOutcome<T> {
  replayed: boolean;
  result: T;
}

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
   *     does not run -- but only when the recorded row's `type` and `userId` are the incoming
   *     command's; otherwise 409 `SYNC_ID_CONFLICT` and the recorded result is not disclosed (Ruling
   *     T1b-a). A command that names its result up front (`resultId`: TRANSFER_RECEIVE's transfer)
   *     must also name the recorded one (compared case-insensitively: a uuid in a URL or payload may
   *     be upper case, the stored one is not), else the same conflict (Ruling T1b-b). The device is not
   *     compared: a regenerated device id still answers DUPLICATE (B5);
   *  3. otherwise `apply` runs with `clientCommandId` set in the tenant context, so every movement it
   *     writes carries the id (B2), and returns the movement or transfer id;
   *  4. the `sync_commands` row is inserted.
   * The session's device id is required before anything runs, so a context without one fails
   * before `apply` writes anything. The id is one command in any letter case: locked, looked up and stored in lower
   * case, as every id our app makes is (a row another client stored in capitals before this is not matched). The
   * caller answers with the id as it was sent. `apply` throwing writes nothing (the caller's transaction rolls
   * back). A hash collision between two ids only serialises them. Taken before any ledger lock: the
   * order every caller shares.
   */
  async once(
    command: { id: string; type: LedgerCommandType; resultId?: string | undefined },
    apply: () => Promise<{ resultId: string }>,
  ): Promise<LedgerOutcome> {
    const tenant = currentTenant();
    const userId = requireUserId();
    const { deviceId } = tenant;
    if (!deviceId) throw new Error('a synced command needs the session device id');
    const db = tenant.db;
    const id = command.id.toLowerCase();
    const key = `${tenant.companyId}:${id}`;
    await db.$executeRaw`SELECT pg_advisory_xact_lock(${SYNC_LOCK_CLASS}::int, hashtext(${key}))`;

    const recorded = await db.syncCommand.findFirst({
      where: { id },
      select: { resultId: true, type: true, userId: true },
    });
    if (recorded) {
      if (
        recorded.type !== command.type ||
        recorded.userId !== userId ||
        (command.resultId !== undefined && recorded.resultId.toLowerCase() !== command.resultId.toLowerCase())
      ) {
        throw DomainException.conflict(ERROR_CODES.SYNC_ID_CONFLICT);
      }
      return { duplicate: true, resultId: recorded.resultId };
    }

    const { resultId } = await tenantStorage.run({ ...tenant, clientCommandId: id }, apply);

    await db.syncCommand.create({
      data: tenantCreate<Prisma.SyncCommandUncheckedCreateInput>({
        id,
        userId,
        deviceId,
        type: command.type,
        resultId,
      }),
      select: { id: true },
    });
    return { duplicate: false, resultId };
  }

  /**
   * An online endpoint's entry with an optional `clientCommandId` (Task 1b, B1), in the request's
   * transaction. With no id, `create` simply runs. With one, it runs through `once`: a first call
   * answers `create`'s result; a recorded id answers `reread(resultId)`, the original result in the
   * same shape, with `replayed` set so the route answers 200. `resultId`, when the route knows it
   * (the transfer in `/transfers/:id/receive`), must equal the recorded one, else 409
   * `SYNC_ID_CONFLICT` before any re-read (Ruling T1b-b). The route calls this before its service
   * takes any lock.
   */
  async online<T extends { id: string }>(
    clientCommandId: string | undefined,
    type: LedgerCommandType,
    create: () => Promise<T>,
    reread: (resultId: string) => Promise<T>,
    resultId?: string,
  ): Promise<OnlineOutcome<T>> {
    if (clientCommandId === undefined) return { replayed: false, result: await create() };
    let created: T | undefined;
    const outcome = await this.once({ id: clientCommandId, type, resultId }, async () => {
      created = await create();
      return { resultId: created.id };
    });
    if (outcome.duplicate || created === undefined) return { replayed: true, result: await reread(outcome.resultId) };
    return { replayed: false, result: created };
  }
}
