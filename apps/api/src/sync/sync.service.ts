import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ZodError, type ZodType } from 'zod';
import {
  createAdjustmentSchema,
  createIssueLinesSchema,
  createIssueSchema,
  createOpeningBalanceSchema,
  createReceiptLinesSchema,
  createReceiptSchema,
  createReturnFromSiteSchema,
  createReturnToSupplierSchema,
  dayInZone,
  ERROR_CODES,
  SyncCommandType,
  syncCommandTypeSchema,
  syncTransferReceivePayloadSchema,
  type RoleValue,
  type SyncCommand,
  type SyncCommandTypeValue,
  type SyncResult,
} from '@raseed/shared';
import type { AccessPayload } from '../auth/token.service';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { SubscriptionService } from '../billing/subscription.service';
import { Clock } from '../common/clock';
import { isLockTimeout } from '../common/errors/busy';
import { DomainException } from '../common/errors/domain.exception';
import { safeTrace } from '../common/errors/safe-error';
import { getEnv } from '../config/env';
import { mondayOf } from '../jobs/metrics-rollup';
import { MovementsController } from '../movements/movements.controller';
import { MovementsService } from '../movements/movements.service';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { TenantSessionCheck, type SubscriptionGate } from '../tenancy/tenant-session-check';
import { TransfersController } from '../transfers/transfers.controller';
import { TransfersService } from '../transfers/transfers.service';
import { SyncCommandLedger } from './sync-command-ledger.service';
import { countOutcomes } from './sync-outcomes';

/** D-044: each command's own transaction budget. */
export const COMMAND_TX_TIMEOUT_MS = 15_000;

/** How one command type is applied: the online endpoint's schema, roles and service method. */
interface CommandHandler {
  schema: ZodType<unknown, unknown>;
  roles: readonly RoleValue[];
  run: (input: never) => Promise<{ resultId: string }>;
}

/** A session check failure inside a command's transaction: it refuses the whole request (401). */
class SessionFailure {
  constructor(readonly cause: unknown) {}
}

/**
 * The command payload failed its online schema. Thrown only by the payload parse, so it alone becomes
 * REJECTED VALIDATION_FAILED: a ZodError thrown anywhere else (inside a service) is not a verdict on
 * the command's fields and stops the batch like any other unexpected error.
 */
export class PayloadRejected {
  constructor(readonly error: ZodError) {}
}

/**
 * The roles an online route admits, read from its own @Roles, so a synced command and its online
 * endpoint can never disagree on who may enter it ("one rule per field").
 */
export function rolesOf(reflector: Reflector, handler: (...args: never[]) => unknown): readonly RoleValue[] {
  const roles = reflector.get<RoleValue[] | undefined>(ROLES_KEY, handler);
  if (!roles || roles.length === 0) throw new Error(`sync: route ${handler.name} declares no @Roles`);
  return roles;
}

const isFieldIssues = (fields: unknown): fields is NonNullable<SyncResult['fields']> =>
  Array.isArray(fields) &&
  fields.every((f: unknown) => {
    const { path, code } = (f ?? {}) as { path?: unknown; code?: unknown };
    return typeof path === 'string' && typeof code === 'string';
  });

/**
 * A refusal the client can show as a sync issue: a DomainException below 500 (not 401) or the
 * payload parse's `PayloadRejected`. Anything else (a 5xx, a database or timeout error, a ZodError
 * from inside a service) is not a verdict on the command, so it returns null and the batch stops
 * (D-044).
 */
export function rejectionOf(id: string, error: unknown): SyncResult | null {
  if (error instanceof PayloadRejected) {
    return {
      id,
      status: 'REJECTED',
      code: ERROR_CODES.VALIDATION_FAILED,
      // Paths and zod issue codes only, as AllExceptionsFilter renders them.
      fields: error.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
    };
  }
  if (error instanceof DomainException) {
    const status = error.getStatus();
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR || status === HttpStatus.UNAUTHORIZED) return null;
    const { fields, ...rest } = error.details ?? {};
    const result: SyncResult = { id, status: 'REJECTED', code: error.code };
    // A list of `{ path, code }` moves to `fields`. Anything else under that key stays in details, not dropped: a web
    // app reads `fields` strictly, and CUSTOM_FIELD_INVALID's `{ key, reason }` there made it refuse the whole answer
    // and keep every queued entry (D-245).
    if (isFieldIssues(fields)) result.fields = fields;
    else if (fields !== undefined) rest['fields'] = fields;
    if (Object.keys(rest).length > 0) result.details = rest;
    return result;
  }
  return null;
}

/** What a TRANSFER_RECEIVE without a string `transferId` names: never a uuid, so never a recorded result. */
export const NO_TRANSFER_NAMED = 'no-transfer-named';

/**
 * The result a command names before it is applied: TRANSFER_RECEIVE's `transferId` (Ruling T1b-b), so
 * a recorded id replayed for another transfer is SYNC_ID_CONFLICT, not that other receipt's DUPLICATE.
 * Read from the raw payload, since the parse runs after the duplicate check. A TRANSFER_RECEIVE whose
 * payload is not an object or whose `transferId` is not a string names `NO_TRANSFER_NAMED`, which
 * mismatches every recorded result, so it can never answer DUPLICATE. Other types name nothing.
 * The ledger compares case-insensitively (a uuid is stored lowercase).
 */
export function namedResult(type: SyncCommandTypeValue, payload: unknown): string | undefined {
  if (type !== SyncCommandType.TRANSFER_RECEIVE) return undefined;
  const transferId = typeof payload === 'object' && payload !== null ? (payload as { transferId?: unknown }).transferId : undefined;
  return typeof transferId === 'string' ? transferId : NO_TRANSFER_NAMED;
}

/**
 * `POST /sync/commands` (D-044). Each command runs in its own tenant transaction through the same
 * schema, role check and service method as its online endpoint; this layer adds only idempotency
 * (`SyncCommandLedger`, B1) and per-command isolation.
 */
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);
  private readonly handlers: Record<SyncCommandTypeValue, CommandHandler>;
  /** D-049: every command is a write, whatever the request's own (exempt) class. */
  private readonly gate: SubscriptionGate;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: SyncCommandLedger,
    movements: MovementsService,
    transfers: TransfersService,
    reflector: Reflector,
    subscriptions: SubscriptionService,
    private readonly clock: Clock,
  ) {
    this.gate = { access: 'write', subscriptions };
    const m = MovementsController.prototype;
    // The movement's id, or the document's (D-240).
    const movement = (r: Promise<{ id: string }>) => r.then((row) => ({ resultId: row.id }));
    this.handlers = {
      [SyncCommandType.RECEIPT]: {
        schema: createReceiptSchema,
        roles: rolesOf(reflector, m.receipt),
        run: (input) => movement(movements.createReceipt(input)),
      },
      [SyncCommandType.ISSUE]: {
        schema: createIssueSchema,
        roles: rolesOf(reflector, m.issue),
        run: (input) => movement(movements.createIssue(input)),
      },
      [SyncCommandType.RECEIPT_LINES]: {
        schema: createReceiptLinesSchema,
        roles: rolesOf(reflector, m.receipts),
        run: (input) => movement(movements.createReceiptLines(input)),
      },
      [SyncCommandType.ISSUE_LINES]: {
        schema: createIssueLinesSchema,
        roles: rolesOf(reflector, m.issues),
        run: (input) => movement(movements.createIssueLines(input)),
      },
      [SyncCommandType.RETURN_FROM_SITE]: {
        schema: createReturnFromSiteSchema,
        roles: rolesOf(reflector, m.returnFromSite),
        run: (input) => movement(movements.createReturnFromSite(input)),
      },
      [SyncCommandType.RETURN_TO_SUPPLIER]: {
        schema: createReturnToSupplierSchema,
        roles: rolesOf(reflector, m.returnToSupplier),
        run: (input) => movement(movements.createReturnToSupplier(input)),
      },
      [SyncCommandType.ADJUSTMENT]: {
        schema: createAdjustmentSchema,
        roles: rolesOf(reflector, m.adjustment),
        run: (input) => movement(movements.createAdjustment(input)),
      },
      [SyncCommandType.OPENING_BALANCE]: {
        schema: createOpeningBalanceSchema,
        roles: rolesOf(reflector, m.openingBalance),
        run: (input) => movement(movements.createOpeningBalance(input)),
      },
      [SyncCommandType.TRANSFER_RECEIVE]: {
        schema: syncTransferReceivePayloadSchema,
        roles: rolesOf(reflector, TransfersController.prototype.receive),
        run: async ({ transferId, ...body }: (typeof syncTransferReceivePayloadSchema)['_output']) => {
          const view = await transfers.receive(transferId, body);
          return { resultId: view.id };
        },
      },
    };
  }

  /**
   * The session is verified once before the loop, so a replaced or inactive session refuses the
   * request (401) before any command runs, and again inside every command's transaction. Then, per
   * command in order: its own `runInTenant` (15 s) whose audit rows carry `<request id>:<command id>`.
   * A refusal becomes REJECTED and the next command runs; an unexpected error stops the batch, and
   * the commands from it on get no result (they stay queued on the client). A first command that only waited too long for
   * a lock answers the whole request SERVER_BUSY (D-243): left without a result, the client would count it towards the
   * three runs after which it sets an entry aside (Ruling F-1), and nothing is wrong with this one.
   *
   * D-049: inside each command's transaction, after the session check and before the ledger, the
   * subscription is resolved; in READ_ONLY or CANCELLED the command is REJECTED SUBSCRIPTION_READ_ONLY
   * `{ status }` without being applied or recorded, so it is not a duplicate when resent after payment.
   * The transaction still commits, keeping `current()`'s write-through.
   */
  async run(commands: readonly SyncCommand[], req: Request, auth: AccessPayload): Promise<SyncResult[]> {
    const base = TenantSessionCheck.contextFor(req, auth);
    const results: SyncResult[] = [];
    // The line is written in `finally`, so a batch the session check aborts (a replaced or inactive session, 401) is
    // logged too, with `aborted: true` and the counts of what ran before it (none, for the pre-loop check).
    let aborted = true;
    try {
      await this.prisma.runInTenant(base, (db) => TenantSessionCheck.verify(db, auth));

      for (const command of commands) {
        const type = syncCommandTypeSchema.safeParse(command.type);
        if (!type.success) {
          results.push({ id: command.id, status: 'REJECTED', code: ERROR_CODES.SYNC_UNKNOWN_TYPE, details: { type: command.type } });
          continue;
        }
        try {
          const outcome = await this.prisma.runInTenant(
            { ...base, requestId: `${base.requestId ?? 'no-request-id'}:${command.id}` },
            async (db) => {
              let refusal: DomainException | null;
              try {
                refusal = await TenantSessionCheck.verifyCommitting(db, auth, this.gate);
              } catch (error) {
                throw new SessionFailure(error);
              }
              if (refusal) return { refusal };
              return this.ledger.once({ id: command.id, type: type.data, resultId: namedResult(type.data, command.payload) }, () =>
                this.apply(type.data, command, auth),
              );
            },
            { timeoutMs: COMMAND_TX_TIMEOUT_MS },
          );
          if ('refusal' in outcome) {
            // A 403 DomainException: rejectionOf makes it REJECTED with `details.status`, as it does FORBIDDEN.
            results.push(rejectionOf(command.id, outcome.refusal)!);
            continue;
          }
          results.push({ id: command.id, status: outcome.duplicate ? 'DUPLICATE' : 'APPLIED', resultId: outcome.resultId });
        } catch (error) {
          if (error instanceof SessionFailure) throw error.cause;
          const rejected = rejectionOf(command.id, error);
          if (rejected) {
            results.push(rejected);
            continue;
          }
          if (results.length === 0 && isLockTimeout(error)) throw error;
          this.logger.error(
            `[${base.requestId ?? 'no-request-id'}] sync command ${command.id} (${type.data}) failed unexpectedly; batch stopped`,
            // Never the raw message: a Prisma error's prints the call's argument values (M9).
            safeTrace(error),
          );
          break;
        }
      }
      aborted = false;
    } finally {
      // One line per batch (M16, audit-16 L19): counts and ids only, never a payload, item name, supplier or
      // supervisor. APPLIED, DUPLICATE and REJECTED map to the three counts; a command after a stopped batch
      // has no result and is in none of them. `msg` is the key pino prints as the line's message.
      const count = (status: SyncResult['status']) => results.filter((r) => r.status === status).length;
      this.logger.log({
        msg: 'sync batch',
        applied: count('APPLIED'),
        rejected: count('REJECTED'),
        duplicate: count('DUPLICATE'),
        companyId: auth.cid,
        userId: auth.sub,
        ...(aborted ? { aborted: true } : {}),
      });
      // After the log line, outside every command's transaction; it never changes the answer or the thrown error.
      await this.recordOutcomes(base, auth.cid, results);
    }
    return results;
  }

  /**
   * M26 (D-197): adds this batch's applied and refused counts to the company's week row (`company_activity_weeks`, counts
   * only), in one statement of its own `runInTenant` as the app role: RLS holds, and the row's `companyId` is the tenant's,
   * so the policy's WITH CHECK passes. Nothing here may fail the request: an error is logged by class and swallowed.
   */
  private async recordOutcomes(base: ReturnType<typeof TenantSessionCheck.contextFor>, companyId: string, results: readonly SyncResult[]): Promise<void> {
    try {
      const { applied, rejected } = countOutcomes(results);
      if (applied + rejected === 0) return;
      if (new Set(getEnv().JOBS_SKIP_COMPANY_IDS).has(companyId.toLowerCase())) return;
      const now = this.clock.now();
      await this.prisma.runInTenant(base, async (db) => {
        const company = await db.company.findFirst({ select: { timezone: true } });
        if (!company) return;
        const weekStart = mondayOf(dayInZone(now, company.timezone));
        await db.$executeRaw`
          INSERT INTO "company_activity_weeks" ("companyId", "weekStart", "syncApplied", "syncRejected", "computedAt")
          VALUES (${companyId}::uuid, ${weekStart}::date, ${applied}, ${rejected}, now())
          ON CONFLICT ("companyId", "weekStart") DO UPDATE
          SET "syncApplied" = "company_activity_weeks"."syncApplied" + EXCLUDED."syncApplied",
              "syncRejected" = "company_activity_weeks"."syncRejected" + EXCLUDED."syncRejected"`;
      });
    } catch (error) {
      this.logger.warn({ msg: 'sync counters failed', error: error instanceof Error ? error.name : typeof error, companyId });
    }
  }

  /**
   * Inside the ledger, after the duplicate check (so a command already applied answers DUPLICATE
   * even from a device id the client has since regenerated, B5): the device, the online route's
   * roles, the online schema, then the online service method. The parse's failure is
   * `PayloadRejected` (VALIDATION_FAILED); a payload's own `clientCommandId` is dropped, since the
   * command's id is the one the ledger records and stamps.
   */
  private async apply(type: SyncCommandTypeValue, command: SyncCommand, auth: AccessPayload): Promise<{ resultId: string }> {
    if (command.deviceId !== auth.did) {
      throw DomainException.conflict(ERROR_CODES.SYNC_WRONG_DEVICE, { deviceId: command.deviceId });
    }
    const handler = this.handlers[type];
    const { role } = currentTenant();
    if (role === null || !handler.roles.includes(role)) throw DomainException.forbidden({ required: handler.roles });
    const parsed = handler.schema.safeParse(command.payload);
    if (!parsed.success) throw new PayloadRejected(parsed.error);
    const { clientCommandId: _ignored, ...input } = parsed.data as { clientCommandId?: unknown };
    return handler.run(input as never);
  }
}
