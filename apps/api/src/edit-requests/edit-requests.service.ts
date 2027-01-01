import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  EditRequestKind,
  EditRequestStatus,
  type EditRequestStatusValue,
  ERROR_CODES,
  MovementType,
  Role,
  createIssueSchema,
  type CreateEditRequestInput,
  type DecideEditRequestInput,
  type EditRequestListQuery,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { cursorInstant } from '../common/cursor-instant';
import { DomainException } from '../common/errors/domain.exception';
import { CorrectionsService, assertVoidableState, parseReplacementFor } from '../movements/corrections.service';
import { MovementsService } from '../movements/movements.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';

const REQUEST_SELECT = {
  id: true,
  kind: true,
  status: true,
  reason: true,
  createdAt: true,
  proposed: true,
  decisionNote: true,
  decisionSeenAt: true,
  requestedBy: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
  // The request's own project, so the queue names it for every kind -- an ISSUE request has no
  // movement to read it from.
  project: { select: { id: true, name: true } },
  movement: {
    select: {
      id: true,
      type: true,
      direction: true,
      qty: true,
      unitPrice: true,
      occurredAt: true,
      supplier: true,
      docNo: true,
      item: { select: { id: true, code: true, nameEn: true, nameAr: true } },
    },
  },
} satisfies Prisma.EditRequestSelect;

type RequestRow = Prisma.EditRequestGetPayload<{ select: typeof REQUEST_SELECT }>;

/** The statuses that are an answer to the requester; a cancellation is their own. */
const DECIDED: EditRequestStatusValue[] = [EditRequestStatus.APPROVED, EditRequestStatus.REJECTED];

function toView(row: RequestRow) {
  const { movement, proposed, decidedBy, decisionNote, decisionSeenAt, ...rest } = row;
  return {
    ...rest,
    proposed: proposed ?? null,
    /** Decided, and its requester has not seen the answer yet (D-219). */
    decisionNew: DECIDED.includes(row.status) && decisionSeenAt === null,
    // Null only on an ISSUE request (M3a), whose issue is written on approval.
    movement: movement
      ? {
          ...movement,
          qty: movement.qty.toString(),
          unitPrice: movement.unitPrice === null ? null : movement.unitPrice.toString(),
        }
      : null,
    ...(decidedBy ? { decidedBy } : {}),
    ...(decisionNote !== null ? { decisionNote } : {}),
  };
}

/** What the lock read returns: only what the decision paths need. */
interface LockedRequest {
  id: string;
  status: string;
  kind: string;
  /** Null exactly on an ISSUE request (edit_requests_issue_without_movement). */
  movementId: string | null;
  proposed: unknown;
  reason: string;
  requestedById: string;
}

/**
 * Edit requests (HANDOVER section 7.4, D-021). A request never touches the ledger by itself;
 * approval runs `CorrectionsService` inside the request transaction, as the approver, with the
 * request's id, so the void, the replacement and the status change commit together or not at all.
 *
 * Lock order (global): the request row first, then the item locks `CorrectionsService` takes.
 */
@Injectable()
export class EditRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly corrections: CorrectionsService,
    private readonly movements: MovementsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Any age: the API accepts a request from the creator whether or not the 24h window has
   * closed (D-021), so no clock edge strands one. The project is derived from the target,
   * never from input -- `edit_requests.projectId` has no FK tying it to the movement's.
   */
  async create(input: CreateEditRequestInput) {
    if (input.kind === EditRequestKind.ISSUE) return this.createIssueRequest(input);
    const userId = requireUserId();
    const target = await this.prisma.db.movement.findFirst({
      where: { id: input.movementId },
      select: { id: true, type: true, projectId: true, createdById: true, voided: true, transferLineId: true },
    });
    if (!target) throw DomainException.notFound('movement');
    await this.projects.assertCanAccess(target.projectId);
    if (target.createdById !== userId) throw DomainException.forbidden();
    // An archived project refuses every ledger write (H-R5), so a request that could only be refused
    // at approval is refused at submit instead.
    await this.projects.assertWritable(target.projectId);
    // No ledger lock: a request only proposes. Approval re-checks under the lock, since returns
    // can appear or vanish after this read.
    await assertVoidableState(this.prisma, target);

    let proposed: Prisma.InputJsonValue | undefined;
    if (input.kind === EditRequestKind.CORRECT) {
      // The same parse the direct correction uses, so a request that passes here cannot be
      // malformed at approval; 422 with `replacement.` paths otherwise.
      const entry = parseReplacementFor(target, input.replacement);
      await this.assertItemExists(entry.input.itemId);
      // A return's source is checked now too (RETURN_SOURCE_INVALID); its quantity only at approval, after the void.
      if (entry.type === MovementType.RETURN_FROM_SITE) await this.movements.assertReturnSource(entry.input);
      // The parsed replacement, never the raw body (audit-10 item 2): keys the type's schema does not name are not
      // stored or echoed. A JSON round trip, as for an ISSUE request, turns occurredAt back into the ISO string
      // approval parses again.
      proposed = JSON.parse(JSON.stringify(entry.input)) as Prisma.InputJsonValue;
    }

    let id: string;
    try {
      ({ id } = await this.prisma.db.editRequest.create({
        data: tenantCreate<Prisma.EditRequestUncheckedCreateInput>({
          projectId: target.projectId,
          movementId: target.id,
          kind: input.kind,
          reason: input.reason,
          proposed,
          requestedById: userId,
        }),
        select: { id: true },
      }));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw DomainException.conflict(ERROR_CODES.EDIT_REQUEST_PENDING, { movementId: target.id });
      }
      throw error;
    }

    await this.audit.record({
      action: 'EDIT_REQUEST_CREATED',
      entity: 'EditRequest',
      entityId: id,
      after: { movementId: target.id, kind: input.kind, reason: input.reason },
    });
    return this.view(id);
  }

  /**
   * An over-plan issue held for a stores manager (D-026). There is no target movement: the project is
   * the proposed issue's own, which must be within the caller's reach (the route admits only a
   * STOREKEEPER, so that is their home project). `proposed` is stored as parsed, and parsed again
   * at approval, where the issue's every check runs against the then-current ledger.
   */
  private async createIssueRequest(input: Extract<CreateEditRequestInput, { kind: 'ISSUE' }>) {
    const userId = requireUserId();
    const { projectId } = input.proposed;
    await this.projects.assertCanAccess(projectId);
    await this.projects.assertWritable(projectId);
    await this.assertItemExists(input.proposed.itemId);
    const proposed = JSON.parse(JSON.stringify(input.proposed)) as Prisma.InputJsonValue;
    const { id } = await this.prisma.db.editRequest.create({
      data: tenantCreate<Prisma.EditRequestUncheckedCreateInput>({
        projectId,
        movementId: null,
        kind: input.kind,
        reason: input.reason,
        proposed,
        requestedById: userId,
      }),
      select: { id: true },
    });
    await this.audit.record({
      action: 'EDIT_REQUEST_CREATED',
      entity: 'EditRequest',
      entityId: id,
      after: { movementId: null, kind: input.kind, reason: input.reason, projectId, itemId: input.proposed.itemId, qty: input.proposed.qty },
    });
    return this.view(id);
  }

  /**
   * The proposed item must be the company's at submit (audit-09 T-09c): a request only stores its body, so without this
   * another company's item id (or any uuid) would sit in the queue until approval refused it. RLS makes a foreign id
   * read as missing: NOT_FOUND, the same answer as the direct entry gives.
   */
  private async assertItemExists(itemId: string): Promise<void> {
    const item = await this.prisma.db.item.findFirst({ where: { id: itemId }, select: { id: true } });
    if (!item) throw DomainException.notFound('item');
  }

  async list(query: EditRequestListQuery) {
    const { role } = currentTenant();
    const userId = requireUserId();
    const where: Prisma.EditRequestWhereInput = {
      ...(role === Role.STOREKEEPER ? { requestedById: userId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    if (query.cursor) {
      const after = decodeCursor(query.cursor);
      where.OR = [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }];
    }
    const rows = await this.prisma.db.editRequest.findMany({
      where,
      select: REQUEST_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toView),
      nextCursor: rows.length > page.length ? encodeCursor(page[page.length - 1]!) : null,
    };
  }

  async pendingCount(): Promise<{ count: number }> {
    return { count: await this.prisma.db.editRequest.count({ where: { status: EditRequestStatus.PENDING } }) };
  }

  /** The caller's own requests with an answer they have not seen (D-219). */
  async unseenDecisionCount(): Promise<number> {
    return this.prisma.db.editRequest.count({ where: this.unseen() });
  }

  /** Marks those of `ids` that are the caller's and decided; any other id changes nothing and is not reported. */
  async markSeen(ids: string[]): Promise<void> {
    await this.prisma.db.editRequest.updateMany({ where: { ...this.unseen(), id: { in: ids } }, data: { decisionSeenAt: new Date() } });
  }

  private unseen(): Prisma.EditRequestWhereInput {
    return { companyId: currentTenant().companyId, requestedById: requireUserId(), status: { in: DECIDED }, decisionSeenAt: null };
  }

  /**
   *  1. lock the request row (RLS and the explicit companyId make a foreign id NOT_FOUND);
   *  2. re-check PENDING under the lock;
   *  3. execute the void or correction as the approver -- its errors propagate, the whole
   *     request transaction rolls back, and the request stays PENDING (D-021);
   *  4. mark APPROVED with the results, and audit.
   */
  async approve(id: string, body: DecideEditRequestInput) {
    const request = await this.lockPending(id);
    if (request.kind === EditRequestKind.ISSUE) return this.approveIssue(request, body);
    if (request.movementId === null) {
      // edit_requests_issue_without_movement makes this unreachable; never treated as a CORRECT,
      // which the ternary below would otherwise do.
      throw new Error(`Edit request ${request.id} of kind ${request.kind} names no movement`);
    }
    const ctx = { editRequestId: request.id };
    const result =
      request.kind === EditRequestKind.VOID
        ? await this.corrections.voidMovement(request.movementId, request.reason, ctx)
        : await this.corrections.correctMovement(request.movementId, request.reason, request.proposed, ctx);
    const replacementMovementId: string | null =
      'replacementMovementId' in result ? (result.replacementMovementId as string) : null;

    await this.decide(request.id, EditRequestStatus.APPROVED, body.note, {
      voidMovementId: result.voidMovementId,
      replacementMovementId,
    });
    await this.audit.record({
      action: 'EDIT_REQUEST_APPROVED',
      entity: 'EditRequest',
      entityId: request.id,
      before: { status: EditRequestStatus.PENDING },
      after: { movementId: request.movementId, voidMovementId: result.voidMovementId, replacementMovementId, note: body.note ?? null },
    });
    return this.view(request.id);
  }

  /**
   * D-026: the issue is created by the approver, through the one issue path, linked to the request.
   * The approver is a STORES_MANAGER, so the plan check passes them; stock, project lists and the
   * back-date limit (at the approver's role, D-021) apply. Any refusal propagates, the request
   * transaction rolls back, and the request stays PENDING. The request row is already locked, so
   * the item lock `createIssue` takes comes after it, in the global lock order.
   */
  private async approveIssue(request: LockedRequest, body: DecideEditRequestInput) {
    const proposed = createIssueSchema.parse(request.proposed);
    const issue = await this.movements.createIssue(proposed, { editRequestId: request.id });
    await this.decide(request.id, EditRequestStatus.APPROVED, body.note, { replacementMovementId: issue.id });
    await this.audit.record({
      action: 'EDIT_REQUEST_APPROVED',
      entity: 'EditRequest',
      entityId: request.id,
      before: { status: EditRequestStatus.PENDING },
      after: { movementId: null, kind: request.kind, issueMovementId: issue.id, note: body.note ?? null },
    });
    return this.view(request.id);
  }

  async reject(id: string, body: DecideEditRequestInput) {
    const request = await this.lockPending(id);
    await this.decide(request.id, EditRequestStatus.REJECTED, body.note, {});
    await this.audit.record({
      action: 'EDIT_REQUEST_REJECTED',
      entity: 'EditRequest',
      entityId: request.id,
      before: { status: EditRequestStatus.PENDING },
      after: { movementId: request.movementId, note: body.note ?? null },
    });
    return this.view(request.id);
  }

  /** Only the requester withdraws their own request; anyone else is FORBIDDEN. */
  async cancel(id: string) {
    const userId = requireUserId();
    const request = await this.lockPending(id, (r) => {
      if (r.requestedById !== userId) throw DomainException.forbidden();
    });
    await this.decide(request.id, EditRequestStatus.CANCELLED, undefined, {});
    await this.audit.record({
      action: 'EDIT_REQUEST_CANCELLED',
      entity: 'EditRequest',
      entityId: request.id,
      before: { status: EditRequestStatus.PENDING },
      after: { movementId: request.movementId },
    });
    return this.view(request.id);
  }

  private async lockPending(id: string, check?: (r: LockedRequest) => void): Promise<LockedRequest> {
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<LockedRequest[]>`
      SELECT "id", "status"::text AS status, "kind"::text AS kind, "movementId", "proposed", "reason", "requestedById"
      FROM "edit_requests"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ${id}::uuid
      FOR UPDATE`;
    const request = rows[0];
    if (!request) throw DomainException.notFound('editRequest');
    check?.(request);
    if (request.status !== EditRequestStatus.PENDING) {
      throw new DomainException(ERROR_CODES.EDIT_REQUEST_NOT_PENDING, HttpStatus.CONFLICT, { status: request.status });
    }
    return request;
  }

  private async decide(
    id: string,
    status: (typeof EditRequestStatus)[keyof typeof EditRequestStatus],
    note: string | undefined,
    results: { voidMovementId?: string; replacementMovementId?: string | null },
  ): Promise<void> {
    const userId = requireUserId();
    await this.prisma.db.editRequest.update({
      where: { id },
      data: {
        status,
        // A cancellation is the requester withdrawing, not a decision by a decider.
        ...(status === EditRequestStatus.CANCELLED ? {} : { decidedById: userId, decidedAt: new Date(), decisionNote: note ?? null, decisionSeenAt: null }),
        voidMovementId: results.voidMovementId ?? null,
        replacementMovementId: results.replacementMovementId ?? null,
      },
    });
  }

  private async view(id: string) {
    return toView(await this.prisma.db.editRequest.findUniqueOrThrow({ where: { id }, select: REQUEST_SELECT }));
  }
}

/** The partial unique index `edit_requests_one_pending`, as Prisma or a raw driver reports 23505. */
function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') return true;
    const meta = error.meta as { code?: unknown } | undefined;
    if (meta?.code === '23505') return true;
  }
  return error instanceof Error && /\b23505\b/.test(error.message);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id])).toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const [createdAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    if (typeof createdAt === 'string' && typeof id === 'string' && UUID.test(id)) {
      const date = cursorInstant(createdAt);
      if (date) return { createdAt: date, id };
    }
  } catch {
    // falls through to the refusal below
  }
  throw new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
    fields: [{ path: 'cursor', code: 'custom' }],
  });
}
