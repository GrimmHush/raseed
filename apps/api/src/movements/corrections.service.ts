import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CORRECTABLE_TYPES,
  ERROR_CODES,
  MovementDirection,
  MovementType,
  movementInputByType,
  roundUnitCost,
  type Decimal,
  type MovementDirectionValue,
  type MovementTypeValue,
} from '@raseed/shared';
import { ZodRealError } from 'zod';
import { AuditService } from '../audit/audit.service';
import { DomainException } from '../common/errors/domain.exception';
import { PlansService } from '../plans/plans.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { ValuationService, type LedgerKey } from '../valuation/valuation.service';
import { actionsFor } from './movement-actions';
import { MovementsService, entryFor, type EntryInput } from './movements.service';

/** Everything the void path decides on, read under the ledger lock. */
const TARGET_SELECT = {
  id: true,
  type: true,
  direction: true,
  projectId: true,
  itemId: true,
  block: true,
  element: true,
  qty: true,
  unitPrice: true,
  occurredAt: true,
  createdAt: true,
  editWindowFrom: true,
  createdById: true,
  voided: true,
  transferLineId: true,
  documentId: true,
} satisfies Prisma.MovementSelect;

type Target = Prisma.MovementGetPayload<{ select: typeof TARGET_SELECT }>;

/** A movement an import undo reverses (`voidImported`): what its VOID row copies. */
export interface VoidTarget {
  id: string;
  projectId: string;
  itemId: string;
  direction: MovementDirectionValue;
  qty: Prisma.Decimal;
  occurredAt: Date;
}

/** Rows per `createMany` / `updateMany` in `voidImported`, as the import write (`IMPORT_CHUNK`). */
const VOID_CHUNK = 500;

/** Approval (Task 6) passes the request it executes; both rows then carry its id. */
export interface CorrectionContext {
  editRequestId?: string;
}

/**
 * Voids and corrections (HANDOVER section 7.4, D-020). The ledger stays append-only: a void is a
 * VOID row plus the target's `voided` flag, and a correction is a void plus a replacement row,
 * judged together on the request's final ledger.
 *
 * Every method runs inside the request transaction, so the rows, the recomputed valuations and
 * the audit row commit together or not at all. Task 6's approval calls the same two methods with
 * `ctx.editRequestId`, inside its own request transaction, after locking the edit request.
 */
@Injectable()
export class CorrectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly valuation: ValuationService,
    private readonly movements: MovementsService,
    private readonly audit: AuditService,
    private readonly plans: PlansService,
  ) {}

  /**
   *  1. read the target (NOT_FOUND) -- only its project and item, to know what to check and lock;
   *  2. scope and project state, before any lock;
   *  3. the ledger lock, then the target re-read under it: everything decided on comes from here;
   *  4. the refusals (already voided, not voidable, has dependents, not permitted);
   *  5. the VOID row and the target's flag;
   *  6. the final-state guard, told about both;
   *  7. the audit row.
   */
  async voidMovement(id: string, reason: string, ctx: CorrectionContext = {}): Promise<{ voidMovementId: string }> {
    const { projectId, itemId } = await this.locate(id);
    await this.projects.assertCanAccess(projectId);
    await this.projects.assertWritable(projectId);

    const keys: LedgerKey[] = [{ projectId, itemId }];
    await this.valuation.lockLedgers(keys);
    const target = await this.readLocked(id);
    await this.assertVoidable(target);
    this.assertPermitted(target, 'void');

    const outBefore = await this.outstandingOf(target);
    const voidMovementId = await this.writeVoid(target, reason, ctx);
    await this.assertReturnsStillCovered(target, outBefore);
    await this.valuation.assertNoNewNegatives({ keys, insertedIds: [voidMovementId], voidedIds: [target.id], replaces: [] });

    await this.audit.record({
      action: 'MOVEMENT_VOIDED',
      entity: 'Movement',
      entityId: target.id,
      before: summary(target),
      after: { voidMovementId, reason, ...(ctx.editRequestId ? { editRequestId: ctx.editRequestId } : {}) },
    });
    return { voidMovementId };
  }

  /**
   * The void above plus a replacement of the same type in the same project, judged once on the
   * final state of both ledgers (D-016 generalised): correcting a receipt of 100 to 95 after 90
   * were issued passes, though the void alone would leave the issue uncovered.
   *
   * The replacement goes through `insertMovement`, so it passes every create check -- scope,
   * inactive item, back-date limit by the actor's role -- except the per-row balance compare
   * (ruling R1: the void restores stock the replacement may use, which the balance row does not
   * show until the recompute). A replacement return also passes the return-source rules, after
   * the original's flag is flipped so its own quantity reads as returnable again.
   *
   * The replacement's `editWindowFrom` is the target's `editWindowFrom ?? createdAt` (ruling R7):
   * the 24h window keeps running from the movement's first entry.
   */
  async correctMovement(
    id: string,
    reason: string,
    replacement: unknown,
    ctx: CorrectionContext = {},
  ): Promise<{ voidMovementId: string; replacementMovementId: string }> {
    const located = await this.locate(id);
    await this.projects.assertCanAccess(located.projectId);
    await this.projects.assertWritable(located.projectId);

    // The type never changes on a row, so reading it before the lock is safe; validating
    // before the lock keeps a malformed body from ever taking one.
    if (!CORRECTABLE_TYPES.includes(located.type)) {
      throw DomainException.conflict(ERROR_CODES.MOVEMENT_NOT_VOIDABLE, { movementId: id });
    }
    // Scope was checked above; the lists (D-025) hold an ISSUE replacement before any lock is taken.
    const entry = await this.movements.normaliseEntry(parseReplacementFor(located, replacement));

    const keys: LedgerKey[] = [
      { projectId: located.projectId, itemId: located.itemId },
      { projectId: entry.input.projectId, itemId: entry.input.itemId },
    ];
    await this.valuation.lockLedgers(keys);
    const target = await this.readLocked(id);
    await this.assertVoidable(target);
    this.assertPermitted(target, 'correct');
    // Owner ruling O3 (D-106): a RECEIPT replacement enters a price only where it differs from the one stored on
    // the row it replaces (read under the lock), so re-sending the accountant's price with a new quantity passes.
    // A price moved onto another item is a new price: it was set per unit of the original item.
    if (entry.type === MovementType.RECEIPT && entersNewPrice(entry.input, target)) {
      await this.movements.assertMayEnterPrices(target.projectId);
    }

    const outBefore = await this.outstandingOf(target);
    const voidMovementId = await this.writeVoid(target, reason, ctx);
    if (entry.type === MovementType.RETURN_FROM_SITE) await this.movements.assertReturnable(entry.input, target);

    const { direction, specific } = entryFor(entry);
    const created = await this.movements.insertMovement(
      entry.type,
      direction,
      entry.input,
      {
        ...specific,
        replacesMovementId: target.id,
        editRequestId: ctx.editRequestId ?? null,
        // Ruling R7: the replacement inherits the window of the movement's first entry, so a
        // correction never restarts it (direct or approved alike: both come through here).
        editWindowFrom: target.editWindowFrom ?? target.createdAt,
        // D-240: still a line of the receipt or issue it was entered on, which then shows the corrected figures.
        documentId: target.documentId,
      },
      { skipBalanceGuard: true },
    );
    await this.assertReturnsStillCovered(target, outBefore);
    await this.valuation.assertNoNewNegatives({
      keys,
      insertedIds: [voidMovementId, created.id],
      voidedIds: [target.id],
      replaces: [{ replacementId: created.id, targetId: target.id }],
    });
    // Rulings M3a-R10 and H-R1: a storekeeper's DIRECT correction of an issue is held to the plan
    // only when it raises the actual of a line that ends over plan (lowering, or changing only tags
    // or date, is allowed unless it moves quantity onto another line that ends over plan). The original is voided and the replacement inserted by now (ruling
    // M3a-R13), under the ledger locks of both items. An approval (editRequestId) is the
    // approver's act and skips it; `assertCorrectionWithinPlan` itself passes every role but STOREKEEPER.
    if (entry.type === MovementType.ISSUE && ctx.editRequestId === undefined) {
      await this.plans.assertCorrectionWithinPlan(
        entry.input.projectId,
        { itemId: target.itemId, tags: { block: target.block, element: target.element }, qty: target.qty },
        {
          itemId: entry.input.itemId,
          tags: { block: entry.input.block ?? null, element: entry.input.element ?? null },
          qty: entry.input.qty,
        },
      );
    }

    const replacementRow = await this.movements.read(created.id);
    await this.audit.record({
      action: 'MOVEMENT_CORRECTED',
      entity: 'Movement',
      entityId: target.id,
      before: summary(target),
      after: {
        voidMovementId,
        replacementMovementId: created.id,
        reason,
        ...(ctx.editRequestId ? { editRequestId: ctx.editRequestId } : {}),
        replacement: {
          projectId: replacementRow.projectId,
          itemId: replacementRow.itemId,
          qty: replacementRow.qty,
          direction: replacementRow.direction,
          unitPrice: replacementRow.unitPrice,
          unitCost: replacementRow.unitCost,
          totalValue: replacementRow.totalValue,
          occurredAt: replacementRow.occurredAt,
        },
      },
    });
    return { voidMovementId, replacementMovementId: created.id };
  }

  /** What the target's project still has out of its item, read before an ISSUE is voided or replaced; null for any other type. */
  private async outstandingOf(target: Pick<VoidTarget, 'projectId' | 'itemId'> & { type: string }): Promise<Decimal | null> {
    return target.type === MovementType.ISSUE ? this.movements.outstandingQty(target.projectId, target.itemId) : null;
  }

  /**
   * D-217 from the other side: taking an issue away, or making it smaller, must not leave more returned than issued,
   * also where the return names no issue. A ledger that was already over is refused only when this makes it worse.
   */
  private async assertReturnsStillCovered(target: Pick<VoidTarget, 'id' | 'projectId' | 'itemId'>, before: Decimal | null): Promise<void> {
    if (before === null) return;
    const after = await this.movements.outstandingQty(target.projectId, target.itemId);
    if (after.isNegative() && after.lessThan(before)) {
      throw DomainException.conflict(ERROR_CODES.MOVEMENT_HAS_DEPENDENTS, { movementId: target.id });
    }
  }

  /**
   * A transfer cancel's reversal of one TRANSFER_OUT (HANDOVER section 7.5 point 4): the same VOID
   * row and flag `voidMovement` writes, WITHOUT its voidable check -- a transfer row is not
   * user-voidable (`assertVoidableState` refuses it, which keeps /movements/:id/void refusing it),
   * because the transfer moves both sides as a unit, and the cancel is that unit's own reversal.
   *
   * Narrow on purpose: only a live TRANSFER_OUT on a transfer line passes; anything else is a
   * caller bug and fails loudly. PRECONDITION: the caller holds the transfer row lock and the
   * ledger lock, has checked the transfer is DISPATCHED and the actor's scope, and judges the
   * final state (`assertNoNewNegatives`) with this id inserted and the target flipped. No audit
   * row here: the cancel audits the transfer as a whole.
   */
  async voidTransferMovement(id: string, reason: string): Promise<string> {
    const target = await this.readLocked(id);
    if (target.type !== MovementType.TRANSFER_OUT || target.transferLineId === null || target.voided) {
      throw new Error(`movement ${id} is not a live TRANSFER_OUT and cannot be reversed by a transfer cancel`);
    }
    return this.writeVoid(target, reason, {});
  }

  /**
   * An import undo's reversal (O1, C22, D-121): `writeVoid`'s VOID row and flag for each target, in bulk -- one
   * `createMany` of VOID rows and one `updateMany({ voided: true })` per 500 targets (the C4 trigger allows
   * false -> true). Each VOID is `writeVoid`'s row: the opposite direction, the same quantity, the target's
   * `occurredAt`, `voidsMovementId` (unique, so a row is never voided twice), `reason`, the caller as creator. The
   * VOID rows carry no `importJobId`: they are the undo's rows, not the import's (C24). Returns the VOID ids, in
   * target order.
   *
   * PRECONDITION (`ImportUndoService.undoLedger`): every target is live and is job `jobId`'s (the flag update is
   * filtered on that tag and the company, and refuses to flip anything else); the caller holds every
   * target's ledger lock (`lockLedgers`), has made the job's refusals (dependents, edit requests, prices) under it,
   * and judges the final state afterwards (`assertNoNewNegatives` with these ids inserted and the targets voided).
   * No audit row here: the undo audits the job as a whole. A flag count other than the chunk's size (a target
   * already voided) fails loudly rather than leaving a VOID that reverses nothing.
   */
  async voidImported(jobId: string, targets: readonly VoidTarget[], reason: string): Promise<string[]> {
    const userId = requireUserId();
    const { companyId } = currentTenant();
    const voidIds: string[] = [];
    for (let i = 0; i < targets.length; i += VOID_CHUNK) {
      const chunk = targets.slice(i, i + VOID_CHUNK);
      const ids = chunk.map(() => randomUUID());
      await this.prisma.db.movement.createMany({
        data: chunk.map((target, j) =>
          tenantCreate<Prisma.MovementUncheckedCreateInput>({
            id: ids[j],
            projectId: target.projectId,
            itemId: target.itemId,
            type: MovementType.VOID,
            direction: target.direction === MovementDirection.IN ? MovementDirection.OUT : MovementDirection.IN,
            qty: target.qty.toString(),
            occurredAt: target.occurredAt,
            voidsMovementId: target.id,
            reason,
            createdById: userId,
          }),
        ),
      });
      const flipped = await this.prisma.db.movement.updateMany({
        // The job's own live rows only: a target id from anywhere else flips nothing and fails the count below.
        where: { id: { in: chunk.map((t) => t.id) }, companyId, importJobId: jobId, voided: false },
        data: { voided: true },
      });
      if (flipped.count !== chunk.length) {
        throw new Error(`voidImported: ${chunk.length - flipped.count} of ${chunk.length} targets were not live`);
      }
      voidIds.push(...ids);
    }
    return voidIds;
  }

  /** RLS hides other companies' rows, so a foreign id is NOT_FOUND, never FORBIDDEN. */
  private async locate(id: string) {
    const row = await this.prisma.db.movement.findFirst({
      where: { id },
      select: { projectId: true, itemId: true, type: true },
    });
    if (!row) throw DomainException.notFound('movement');
    return row;
  }

  private readLocked(id: string): Promise<Target> {
    return this.prisma.db.movement.findUniqueOrThrow({ where: { id }, select: TARGET_SELECT });
  }

  /**
   * The ledger-state refusals, in the order the brief fixes. Run under the lock: a concurrent
   * void of the same row is what the first one catches, and a concurrent return naming an issue
   * takes the same item lock, so the dependents read cannot go stale either.
   */
  private assertVoidable(target: Target): Promise<void> {
    return assertVoidableState(this.prisma, target);
  }

  /** D-020's table, from `actionsFor`. A creator whose window has closed is told so, not just refused. */
  // `projectArchived: false`: both callers ran `assertWritable` first, which refuses an archived project (PROJECT_ARCHIVED) before this table is read.
  private assertPermitted(target: Target, action: 'void' | 'correct'): void {
    const { role } = currentTenant();
    const userId = requireUserId();
    const allowed = actionsFor({ ...target, projectArchived: false }, { userId, role }, new Date());
    if (allowed[action]) return;
    if (allowed.requestEdit) {
      throw new DomainException(ERROR_CODES.EDIT_WINDOW_CLOSED, HttpStatus.FORBIDDEN, { movementId: target.id });
    }
    throw DomainException.forbidden();
  }

  /**
   * Ruling R2: inserted here, not through `insertMovement`. A VOID reverses a row at that row's
   * own date, so the back-date limit does not apply, and it lands no new stock, so neither does
   * the inactive-item check. Opposite direction, same quantity, the target's `occurredAt`: the
   * pair cancels in place. `voidsMovementId` is unique, so a second VOID of one row cannot exist
   * even if a future path forgot the lock.
   */
  private async writeVoid(target: Target, reason: string, ctx: CorrectionContext): Promise<string> {
    const userId = requireUserId();
    const { id } = await this.prisma.db.movement.create({
      data: tenantCreate<Prisma.MovementUncheckedCreateInput>({
        projectId: target.projectId,
        itemId: target.itemId,
        type: MovementType.VOID,
        direction: target.direction === MovementDirection.IN ? MovementDirection.OUT : MovementDirection.IN,
        qty: target.qty.toString(),
        occurredAt: target.occurredAt,
        voidsMovementId: target.id,
        reason,
        createdById: userId,
        editRequestId: ctx.editRequestId ?? null,
      }),
      select: { id: true },
    });
    await this.prisma.db.movement.update({ where: { id: target.id }, data: { voided: true } });
    return id;
  }
}

/**
 * D-020's ledger-state refusals, in the order the brief fixes: already voided, not voidable
 * (a VOID, a transfer row, a non-correctable type), and an ISSUE that live returns name. The one
 * copy, shared by the void/correct paths (which run it under the ledger lock) and by an edit
 * request at submit time, so the two cannot drift. At submit no lock is needed: the request is
 * only a proposal, and approval re-checks under the lock.
 */
export async function assertVoidableState(
  prisma: PrismaService,
  target: { id: string; type: MovementTypeValue; voided: boolean; transferLineId: string | null },
): Promise<void> {
  if (target.voided) throw DomainException.conflict(ERROR_CODES.MOVEMENT_ALREADY_VOIDED, { movementId: target.id });
  if (
    target.type === MovementType.VOID ||
    target.transferLineId !== null ||
    !CORRECTABLE_TYPES.includes(target.type)
  ) {
    throw DomainException.conflict(ERROR_CODES.MOVEMENT_NOT_VOIDABLE, { movementId: target.id });
  }
  if (target.type === MovementType.ISSUE) {
    const returns = (await liveReturnsNaming(prisma, [target.id])).get(target.id) ?? 0;
    // D-019: those returns are valued at this issue's cost; void them first.
    if (returns > 0) throw DomainException.conflict(ERROR_CODES.MOVEMENT_HAS_DEPENDENTS, { movementId: target.id, returns });
  }
}

/**
 * D-019's dependents of issues: how many live RETURN_FROM_SITE rows name each of `issueIds` (an issue no live
 * return names is absent), leaving out the returns in `except`. The one copy of the query, shared by
 * `assertVoidableState` (nothing excluded) and an import undo (`except` = the job's own rows, which it voids with
 * their issue, D-121).
 */
export async function liveReturnsNaming(
  prisma: PrismaService,
  issueIds: readonly string[],
  except: ReadonlySet<string> = new Set(),
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (issueIds.length === 0) return counts;
  const returns = await prisma.db.movement.findMany({
    where: {
      sourceMovementId: { in: [...issueIds] },
      type: MovementType.RETURN_FROM_SITE,
      voided: false,
      ...(except.size > 0 ? { id: { notIn: [...except] } } : {}),
    },
    select: { sourceMovementId: true },
  });
  for (const { sourceMovementId } of returns) counts.set(sourceMovementId!, (counts.get(sourceMovementId!) ?? 0) + 1);
  return counts;
}

/**
 * The replacement's shape and its project, checked against the stored row. Shared by a direct
 * correction and by an edit request at submit time (Task 6), so the two cannot drift.
 */
export function parseReplacementFor(target: { type: MovementTypeValue; projectId: string }, replacement: unknown): EntryInput {
  const entry = parseReplacement(target.type, replacement);
  if (entry.input.projectId !== target.projectId) {
    throw new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
      fields: [{ path: 'replacement.projectId', code: 'custom' }],
    });
  }
  return entry;
}

/**
 * The replacement, parsed by the schema of the STORED row's type -- never anything in the body.
 * A ZodError is rethrown with every path under `replacement.`, so AllExceptionsFilter renders the
 * same VALIDATION_FAILED a route-level schema would, pointing at the field the client sent.
 */
function parseReplacement(type: MovementTypeValue, replacement: unknown): EntryInput {
  const schema = movementInputByType[type as keyof typeof movementInputByType];
  const parsed = schema.safeParse(replacement);
  if (!parsed.success) {
    // ZodRealError, what zod 4's parse throws: an Error (as zod 3's ZodError was) that is still `instanceof ZodError`.
    throw new ZodRealError(parsed.error.issues.map((issue) => ({ ...issue, path: ['replacement', ...issue.path] })));
  }
  return { type, input: parsed.data } as EntryInput;
}

/**
 * Whether a replacement carries a price (0 counts) other than the stored one, or the stored one moved onto another
 * item; none sent is not a price.
 */
function entersNewPrice(
  sent: { itemId: string; unitPrice?: string },
  stored: { itemId: string; unitPrice: Prisma.Decimal | null },
): boolean {
  if (sent.unitPrice === undefined) return false;
  // uuids: a client may send upper case for the same item.
  if (sent.itemId.toLowerCase() !== stored.itemId.toLowerCase() || stored.unitPrice === null) return true;
  return !roundUnitCost(sent.unitPrice).equals(stored.unitPrice.toString());
}

function summary(target: Target) {
  return {
    type: target.type,
    direction: target.direction,
    projectId: target.projectId,
    itemId: target.itemId,
    qty: target.qty.toString(),
    unitPrice: target.unitPrice === null ? null : target.unitPrice.toString(),
    occurredAt: target.occurredAt.toISOString(),
    createdById: target.createdById,
  };
}
