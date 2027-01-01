import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  COMPANY_WIDE_ROLES,
  ERROR_CODES,
  MovementDirection,
  MovementType,
  ProjectStatus,
  Role,
  TransferStatus,
  dec,
  roundMoney,
  roundQty,
  type CancelTransferInput,
  type Decimal,
  type DispatchTransferInput,
  type ReceiveRestInput,
  type ReceiveTransferInput,
  type RoleValue,
  type TransferListQuery,
  type TransferStatusValue,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { cursorInstant } from '../common/cursor-instant';
import { DomainException } from '../common/errors/domain.exception';
import { CorrectionsService } from '../movements/corrections.service';
import { MovementsService } from '../movements/movements.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { ValuationService, ledgerKey, type LedgerKey } from '../valuation/valuation.service';

const PROJECT_REF = { select: { id: true, name: true } } as const;
const USER_REF = { select: { id: true, name: true } } as const;

const DETAIL_SELECT = {
  id: true,
  status: true,
  occurredAt: true,
  docNo: true,
  note: true,
  receivedAt: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  fromProject: PROJECT_REF,
  toProject: { select: { id: true, name: true, status: true } },
  dispatchedBy: USER_REF,
  receivedBy: USER_REF,
  cancelledBy: USER_REF,
  lines: {
    select: {
      id: true,
      sentQty: true,
      receivedQty: true,
      unitCost: true,
      item: { select: { id: true, code: true, nameEn: true, nameAr: true, unit: true } },
    },
    orderBy: { item: { code: 'asc' } },
  },
} satisfies Prisma.TransferSelect;

const LIST_SELECT = {
  id: true,
  status: true,
  occurredAt: true,
  receivedAt: true,
  createdAt: true,
  fromProject: PROJECT_REF,
  toProject: PROJECT_REF,
  lines: { select: { sentQty: true, receivedQty: true, unitCost: true } },
} satisfies Prisma.TransferSelect;

type DetailRow = Prisma.TransferGetPayload<{ select: typeof DETAIL_SELECT }>;

/** What the transfer row lock returns: only what receive, receive-rest and cancel decide on. */
interface LockedTransfer {
  id: string;
  status: TransferStatusValue;
  fromProjectId: string;
  toProjectId: string;
  occurredAt: Date;
  receivedAt: Date | null;
}

const RECEIVERS: readonly RoleValue[] = [Role.STOREKEEPER, Role.STORES_MANAGER];
const CANCELLERS: readonly RoleValue[] = [Role.STOREKEEPER, Role.STORES_MANAGER, Role.MANAGEMENT];

/** The shape AllExceptionsFilter renders for a ZodError, so a client handles one 422. */
function fieldInvalid(path: string): DomainException {
  return new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
    fields: [{ path, code: 'custom' }],
  });
}

function str(value: Prisma.Decimal | null): string | null {
  return value === null ? null : value.toString();
}

/**
 * A line's shortfall once received: the quantity that never arrived, and its value at the line's
 * unit cost (D-022). Null while nothing has been received -- a line in transit is not short.
 */
export function shortfall(line: { sentQty: Prisma.Decimal; receivedQty: Prisma.Decimal | null; unitCost: Prisma.Decimal | null }) {
  if (line.receivedQty === null) return null;
  const qty = dec(line.sentQty.toString()).minus(line.receivedQty.toString());
  const value = roundMoney(qty.times(line.unitCost?.toString() ?? 0));
  return { qty, value };
}

/** The discrepancy of a whole transfer: whether any line is short, and the summed value. */
export function discrepancy(lines: readonly Parameters<typeof shortfall>[0][]) {
  let has = false;
  let value: Decimal = dec(0);
  for (const line of lines) {
    const short = shortfall(line);
    if (!short) continue;
    if (short.qty.greaterThan(0)) has = true;
    value = value.plus(short.value);
  }
  return { hasDiscrepancy: has, discrepancyValue: value.toString() };
}

/**
 * Two-step transfers between projects of one company (HANDOVER section 7.5, D-018, D-022).
 *
 * Every write runs inside the request transaction the tenant interceptor opened, so the transfer,
 * its lines, the movements, the recomputed valuations and the audit row commit together or not at
 * all. Lock order, shared with every other writer: the transfer row (receive, receive-rest and cancel), then the
 * item rows in ascending id (`lockLedgers`). Dispatch, which has no transfer row yet, takes a key
 * share on both project rows first, so an archive (which locks its project row FOR UPDATE) can
 * never interleave with it; receive-rest, which an archive does not wait for, takes the same key share on the destination.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly valuation: ValuationService,
    private readonly movements: MovementsService,
    private readonly corrections: CorrectionsService,
    private readonly audit: AuditService,
  ) {}

  /**
   *  1. scope on the source (FORBIDDEN);
   *  2. both projects writable; the destination must exist in this company (NOT_FOUND);
   *  3. the back-date limit -- applied per TRANSFER_OUT by `insertMovement`, before its insert;
   *  4. the ledger locks, then the balances read under them;
   *  5. the transfer; 6. per line, the line and then its TRANSFER_OUT carrying `transferLineId`;
   *  7. the final-state guard; 8. each line's `unitCost` from its replayed TRANSFER_OUT;
   *  9. the audit row.
   */
  async dispatch(input: DispatchTransferInput) {
    const { fromProjectId, toProjectId } = input;
    await this.projects.assertCanAccess(fromProjectId);
    await this.lockProjects(fromProjectId, toProjectId);
    await this.projects.assertWritable(fromProjectId);
    await this.projects.assertWritable(toProjectId);

    const keys: LedgerKey[] = input.lines.map((l) => ({ projectId: fromProjectId, itemId: l.itemId }));
    const available = await this.valuation.lockLedgers(keys);

    const userId = requireUserId();
    const transfer = await this.prisma.db.transfer.create({
      data: tenantCreate<Prisma.TransferUncheckedCreateInput>({
        fromProjectId,
        toProjectId,
        occurredAt: input.occurredAt,
        dispatchedById: userId,
        docNo: input.docNo ?? null,
        note: input.note ?? null,
      }),
      select: { id: true },
    });

    const outs: { lineId: string; movementId: string }[] = [];
    for (const l of input.lines) {
      // The line first: the movement points at it, and the link runs only that way.
      const line = await this.prisma.db.transferLine.create({
        data: tenantCreate<Prisma.TransferLineUncheckedCreateInput>({
          transferId: transfer.id,
          itemId: l.itemId,
          sentQty: roundQty(l.qty).toString(),
        }),
        select: { id: true },
      });
      // Each item appears once per transfer (the schema refuses duplicates), so each `available`
      // is this ledger's balance untouched by an earlier insert of this request.
      const out = await this.movements.insertMovement(
        MovementType.TRANSFER_OUT,
        MovementDirection.OUT,
        { projectId: fromProjectId, itemId: l.itemId, qty: l.qty, occurredAt: input.occurredAt },
        { transferLineId: line.id, docNo: input.docNo ?? null },
        { skipActiveCheck: true, available: available.get(ledgerKey({ projectId: fromProjectId, itemId: l.itemId })) },
      );
      outs.push({ lineId: line.id, movementId: out.id });
    }

    await this.valuation.assertNoNewNegatives({ keys, insertedIds: outs.map((o) => o.movementId), voidedIds: [], replaces: [] });

    // The recompute above already carried each new TRANSFER_OUT's cost onto its line (D-018);
    // written again here from the stored row, so the line's cost never depends on that detail.
    const costByLine = new Map<string, string | null>();
    for (const o of outs) {
      const { unitCost } = await this.prisma.db.movement.findUniqueOrThrow({ where: { id: o.movementId }, select: { unitCost: true } });
      await this.prisma.db.transferLine.updateMany({ where: { id: o.lineId }, data: { unitCost: str(unitCost) } });
      costByLine.set(o.lineId, str(unitCost));
    }

    const view = await this.view(transfer.id);
    await this.audit.record({
      action: 'TRANSFER_DISPATCHED',
      entity: 'Transfer',
      entityId: transfer.id,
      after: {
        fromProjectId,
        toProjectId,
        occurredAt: input.occurredAt.toISOString(),
        docNo: input.docNo ?? null,
        lines: view.lines.map((l) => ({ lineId: l.id, itemId: l.item.id, sentQty: l.sentQty, unitCost: costByLine.get(l.id) ?? null })),
      },
    });
    return view;
  }

  /**
   *  1. the transfer row lock; 2. DISPATCHED, re-checked under it;
   *  3. scope and state of the destination;
   *  4. the lines must be exactly the transfer's, none over-received, dated no earlier than dispatch;
   *  5. the ledger locks;
   *  6. a TRANSFER_IN per line received above zero, at the line's unit cost; every line's receivedQty;
   *  7. RECEIVED or PARTIALLY_RECEIVED; 8. the destination ledgers recomputed;
   *  9. the audit row, discrepancies included.
   */
  async receive(id: string, input: ReceiveTransferInput) {
    const transfer = await this.lockDispatched(id);
    const { toProjectId } = transfer;
    await this.projects.assertCanAccess(toProjectId);
    await this.projects.assertWritable(toProjectId);

    const sent = await this.prisma.db.transferLine.findMany({
      where: { transferId: id },
      select: { id: true, itemId: true, sentQty: true },
    });
    const byId = new Map(sent.map((l) => [l.id, l]));
    if (input.lines.length !== sent.length || input.lines.some((l) => !byId.has(l.lineId))) {
      throw DomainException.conflict(ERROR_CODES.TRANSFER_LINES_MISMATCH, {
        expected: sent.map((l) => l.id),
        received: input.lines.map((l) => l.lineId),
      });
    }
    input.lines.forEach((l, index) => {
      if (roundQty(l.receivedQty).greaterThan(byId.get(l.lineId)!.sentQty.toString())) {
        throw fieldInvalid(`lines.${index}.receivedQty`);
      }
    });
    // Cost flows forward in time only (D-018): this is also what makes propagation terminate.
    if (input.occurredAt < transfer.occurredAt) throw fieldInvalid('occurredAt');

    const keys: LedgerKey[] = sent.map((l) => ({ projectId: toProjectId, itemId: l.itemId }));
    await this.valuation.lockLedgers(keys);

    const costs = await this.lineCosts(id);

    // The TRANSFER_INs written per destination ledger: each ledger's recompute resumes from before them (D-195).
    const received = new Map<string, string[]>(keys.map((key) => [ledgerKey(key), []]));
    let complete = true;
    const discrepancies: { lineId: string; itemId: string; shortQty: string; shortValue: string }[] = [];
    for (const l of input.lines) {
      const line = byId.get(l.lineId)!;
      const receivedQty = roundQty(l.receivedQty);
      const unitCost = costs.get(line.id) ?? null;
      if (receivedQty.greaterThan(0)) {
        const inId = await this.insertReceived(toProjectId, { id: line.id, itemId: line.itemId, qty: l.receivedQty }, costs, input.occurredAt);
        received.get(ledgerKey({ projectId: toProjectId, itemId: line.itemId }))!.push(inId);
      }
      await this.prisma.db.transferLine.update({ where: { id: line.id }, data: { receivedQty: receivedQty.toString() } });

      const short = shortfall({ sentQty: line.sentQty, receivedQty: new Prisma.Decimal(receivedQty.toString()), unitCost });
      if (short && short.qty.greaterThan(0)) {
        complete = false;
        discrepancies.push({ lineId: line.id, itemId: line.itemId, shortQty: short.qty.toString(), shortValue: short.value.toString() });
      }
    }

    const status = complete ? TransferStatus.RECEIVED : TransferStatus.PARTIALLY_RECEIVED;
    const userId = requireUserId();
    await this.prisma.db.transfer.update({
      where: { id },
      data: { status, receivedAt: input.occurredAt, receivedById: userId },
      select: { id: true },
    });

    // Inbound only, so no position can turn negative (D-016's cheap half); a plain recompute. A ledger whose lines were all
    // received at zero gained no row and is left alone: an empty id list would replay it whole (M24 final review).
    for (const key of keys) {
      const ids = received.get(ledgerKey(key))!;
      if (ids.length > 0) await this.valuation.recompute(key.projectId, key.itemId, { movementIds: ids });
    }

    await this.audit.record({
      action: 'TRANSFER_RECEIVED',
      entity: 'Transfer',
      entityId: id,
      before: { status: TransferStatus.DISPATCHED },
      after: {
        status,
        receivedAt: input.occurredAt.toISOString(),
        lines: input.lines.map((l) => ({ lineId: l.lineId, receivedQty: roundQty(l.receivedQty).toString() })),
        discrepancies,
      },
    });
    return this.view(id);
  }

  /**
   * D-239: what arrived after a short receipt, as often as needed.
   *  1. the transfer row lock, so two of these never both count the same missing quantity;
   *  2. scope, then the destination's key share and state: an archive waits for goods in transit, not for short ones;
   *  3. lines of this transfer only; PARTIALLY_RECEIVED, read under the lock;
   *  4. each line at most what is still missing, dated no earlier than the first receipt;
   *  5. the ledger locks; 6. one more TRANSFER_IN per line, at the line's unit cost; the line's receivedQty grows;
   *  7. RECEIVED once nothing is missing, which is what ends the shortfall and its alert. `receivedAt` and `receivedBy`
   *     stay the first receipt's; 8. the destination ledgers recomputed; 9. the audit row.
   */
  async receiveRest(id: string, input: ReceiveRestInput) {
    const transfer = await this.lockTransfer(id);
    const { toProjectId } = transfer;
    await this.projects.assertCanAccess(toProjectId);
    await this.lockProjects(toProjectId);
    await this.projects.assertWritable(toProjectId);

    const lines = await this.prisma.db.transferLine.findMany({
      where: { transferId: id },
      select: { id: true, itemId: true, sentQty: true, receivedQty: true },
    });
    const byId = new Map(
      lines.map((l) => [l.id, { itemId: l.itemId, sent: dec(l.sentQty.toString()), received: dec(l.receivedQty?.toString() ?? 0) }]),
    );
    if (input.lines.some((l) => !byId.has(l.lineId))) {
      throw DomainException.conflict(ERROR_CODES.TRANSFER_LINES_MISMATCH, {
        expected: lines.map((l) => l.id),
        received: input.lines.map((l) => l.lineId),
      });
    }
    if (transfer.status !== TransferStatus.PARTIALLY_RECEIVED) {
      throw DomainException.conflict(ERROR_CODES.TRANSFER_NOT_SHORT, { status: transfer.status });
    }
    input.lines.forEach((l, index) => {
      const line = byId.get(l.lineId)!;
      const missing = line.sent.minus(line.received);
      // Sent from a form that showed another figure: part arrived since, perhaps by this same form, whose answer was lost.
      if (l.missingQty !== undefined && !roundQty(l.missingQty).equals(missing)) throw fieldInvalid(`lines.${index}.qty`);
      if (roundQty(l.qty).greaterThan(missing)) throw fieldInvalid(`lines.${index}.qty`);
    });
    // The first receipt is never before the dispatch, so this keeps cost flowing forward in time as well (D-018).
    if (input.occurredAt < (transfer.receivedAt ?? transfer.occurredAt)) throw fieldInvalid('occurredAt');

    const keys: LedgerKey[] = input.lines.map((l) => ({ projectId: toProjectId, itemId: byId.get(l.lineId)!.itemId }));
    await this.valuation.lockLedgers(keys);
    const costs = await this.lineCosts(id);

    const inserted: { itemId: string; movementId: string }[] = [];
    for (const l of input.lines) {
      const line = byId.get(l.lineId)!;
      const movementId = await this.insertReceived(toProjectId, { id: l.lineId, itemId: line.itemId, qty: l.qty }, costs, input.occurredAt);
      line.received = line.received.plus(roundQty(l.qty));
      await this.prisma.db.transferLine.update({ where: { id: l.lineId }, data: { receivedQty: line.received.toString() } });
      inserted.push({ itemId: line.itemId, movementId });
    }

    const complete = [...byId.values()].every((line) => line.received.equals(line.sent));
    const status = complete ? TransferStatus.RECEIVED : TransferStatus.PARTIALLY_RECEIVED;
    if (complete) await this.prisma.db.transfer.update({ where: { id }, data: { status }, select: { id: true } });

    // An item appears once in a transfer, so each ledger gained exactly one row. Inbound only, as in `receive`.
    for (const { itemId, movementId } of inserted) await this.valuation.recompute(toProjectId, itemId, { movementIds: [movementId] });

    await this.audit.record({
      action: 'TRANSFER_REST_RECEIVED',
      entity: 'Transfer',
      entityId: id,
      before: { status: TransferStatus.PARTIALLY_RECEIVED },
      after: {
        status,
        occurredAt: input.occurredAt.toISOString(),
        lines: input.lines.map((l) => {
          const line = byId.get(l.lineId)!;
          return { lineId: l.lineId, itemId: line.itemId, qty: roundQty(l.qty).toString(), shortQty: line.sent.minus(line.received).toString() };
        }),
      },
    });
    return this.view(id);
  }

  /**
   *  1. the transfer row lock; 2. DISPATCHED, re-checked under it (nothing received yet);
   *  3. scope and state of the source; 4. the ledger locks;
   *  5. per line, a VOID of its TRANSFER_OUT at the dispatch's date, and the flag;
   *  6. CANCELLED; 7. the final-state guard over the source ledgers; 8. the audit row.
   */
  async cancel(id: string, input: CancelTransferInput) {
    const transfer = await this.lockDispatched(id);
    const { fromProjectId } = transfer;
    await this.projects.assertCanAccess(fromProjectId);
    await this.projects.assertWritable(fromProjectId);

    const lines = await this.prisma.db.transferLine.findMany({ where: { transferId: id }, select: { id: true, itemId: true } });
    const keys: LedgerKey[] = lines.map((l) => ({ projectId: fromProjectId, itemId: l.itemId }));
    await this.valuation.lockLedgers(keys);

    const outs: string[] = [];
    const voids: string[] = [];
    for (const line of lines) {
      const out = await this.liveOut(line.id);
      outs.push(out);
      voids.push(await this.corrections.voidTransferMovement(out, input.reason));
    }

    const userId = requireUserId();
    await this.prisma.db.transfer.update({
      where: { id },
      data: { status: TransferStatus.CANCELLED, cancelledAt: new Date(), cancelledById: userId, cancelReason: input.reason },
      select: { id: true },
    });

    // Reversing an outbound row only raises the balance, so this cannot refuse; it is the guard
    // anyway, told about every row inserted and flipped, so the cancel is judged like any write.
    await this.valuation.assertNoNewNegatives({ keys, insertedIds: voids, voidedIds: outs, replaces: [] });

    await this.audit.record({
      action: 'TRANSFER_CANCELLED',
      entity: 'Transfer',
      entityId: id,
      before: { status: TransferStatus.DISPATCHED },
      after: { status: TransferStatus.CANCELLED, reason: input.reason, voidMovementIds: voids },
    });
    return this.view(id);
  }

  /**
   * Section 7.5: a destination storekeeper sees only transfers addressed to their project. A
   * scoped role (STOREKEEPER, ACCOUNTANT) therefore sees those whose destination OR source is its
   * home project -- an outgoing transfer is its own. Company-wide roles see every transfer,
   * narrowed by `projectId` if given. `direction` reads relative to that project.
   */
  async list(query: TransferListQuery) {
    const project = await this.listProject(query.projectId);
    const where: Prisma.TransferWhereInput = { ...(query.status ? { status: query.status } : {}) };
    if (project !== null) {
      if (query.direction === 'incoming') where.toProjectId = project;
      else if (query.direction === 'outgoing') where.fromProjectId = project;
      else where.OR = [{ toProjectId: project }, { fromProjectId: project }];
    }
    const and: Prisma.TransferWhereInput[] = [];
    if (query.cursor) {
      const after = decodeCursor(query.cursor);
      and.push({ OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] });
    }
    if (and.length > 0) where.AND = and;

    const rows = await this.prisma.db.transfer.findMany({
      where,
      select: LIST_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      items: page.map((t) => ({
        id: t.id,
        status: t.status,
        from: t.fromProject,
        to: t.toProject,
        occurredAt: t.occurredAt.toISOString(),
        receivedAt: t.receivedAt?.toISOString() ?? null,
        lineCount: t.lines.length,
        ...discrepancy(t.lines),
      })),
      nextCursor: rows.length > page.length ? encodeCursor(page[page.length - 1]!) : null,
    };
  }

  /**
   * Where a transfer from `fromProjectId` may go: the company's other ACTIVE projects, by name. A storekeeper's
   * own project list is home-scoped, so this is the only place they learn the others -- id and name, nothing else.
   */
  async destinations(fromProjectId: string) {
    await this.projects.assertCanAccess(fromProjectId);
    return this.prisma.db.project.findMany({
      where: { status: ProjectStatus.ACTIVE, id: { not: fromProjectId } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** The header, the lines and what the reader may do with it -- decided here, not by the client. */
  async detail(id: string) {
    const view = await this.view(id);
    if (!this.reaches(view.from.id) && !this.reaches(view.to.id)) throw DomainException.forbidden();
    return view;
  }

  /**
   * Every DISPATCHED transfer into one of `projectIds`, as `detail` shows each one (D-045, the offline
   * reference snapshot): one query, mapped through the same view, so `canReceive` is the one rule. No
   * access check: the caller passes only projects the reader reaches.
   */
  async inTransitTo(projectIds: readonly string[]) {
    if (projectIds.length === 0) return [];
    const rows = await this.prisma.db.transfer.findMany({
      where: { status: TransferStatus.DISPATCHED, toProjectId: { in: [...projectIds] } },
      select: DETAIL_SELECT,
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => this.toView(row));
  }

  private async view(id: string) {
    const row = await this.prisma.db.transfer.findFirst({ where: { id }, select: DETAIL_SELECT });
    if (!row) throw DomainException.notFound('transfer');
    return this.toView(row);
  }

  private toView(t: DetailRow) {
    const { role } = currentTenant();
    const inTransit = t.status === TransferStatus.DISPATCHED;
    return {
      id: t.id,
      status: t.status,
      from: t.fromProject,
      to: { id: t.toProject.id, name: t.toProject.name },
      occurredAt: t.occurredAt.toISOString(),
      docNo: t.docNo,
      note: t.note,
      dispatchedBy: t.dispatchedBy,
      receivedAt: t.receivedAt?.toISOString() ?? null,
      receivedBy: t.receivedBy,
      cancelledAt: t.cancelledAt?.toISOString() ?? null,
      cancelledBy: t.cancelledBy,
      cancelReason: t.cancelReason,
      createdAt: t.createdAt.toISOString(),
      ...discrepancy(t.lines),
      // The same rules the write paths enforce: role, scope on the side that acts, and status.
      canReceive: inTransit && role !== null && RECEIVERS.includes(role) && this.reaches(t.toProject.id),
      canCancel: inTransit && role !== null && CANCELLERS.includes(role) && this.reaches(t.fromProject.id),
      // D-239: an archived project takes no stock, and unlike one in transit a short transfer does not hold its archive back.
      canReceiveRest:
        t.status === TransferStatus.PARTIALLY_RECEIVED &&
        role !== null &&
        RECEIVERS.includes(role) &&
        this.reaches(t.toProject.id) &&
        t.toProject.status === ProjectStatus.ACTIVE,
      toArchived: t.toProject.status === ProjectStatus.ARCHIVED,
      // No unit cost: no screen shows it, and it is the sending project's average, which the receiver may not read before receiving (D-211).
      lines: t.lines.map((l) => {
        const short = shortfall(l);
        return {
          id: l.id,
          item: l.item,
          sentQty: l.sentQty.toString(),
          receivedQty: str(l.receivedQty),
          shortQty: short ? short.qty.toString() : null,
          shortValue: short ? short.value.toString() : null,
        };
      }),
    };
  }

  /** `assertCanAccess` as a boolean, for decisions that are not refusals. */
  private reaches(projectId: string): boolean {
    const { role, homeProjectId } = currentTenant();
    if (role === null) return false;
    return COMPANY_WIDE_ROLES.includes(role) || homeProjectId === projectId;
  }

  /** The project a list is relative to: a scoped role's home (FORBIDDEN for another), or the filter. */
  private async listProject(projectId: string | undefined): Promise<string | null> {
    const { role, homeProjectId } = currentTenant();
    if (role === null) throw DomainException.forbidden();
    if (COMPANY_WIDE_ROLES.includes(role)) return projectId ?? null;
    if (projectId !== undefined) await this.projects.assertCanAccess(projectId);
    if (homeProjectId === null) throw DomainException.forbidden();
    return homeProjectId;
  }

  /**
   * `FOR KEY SHARE` on the named project rows, before their state is read. It does not block another
   * dispatch or a movement (every foreign-key insert takes the same lock), but it conflicts with
   * the `FOR UPDATE` an archive takes, so a project cannot be archived between this check and the
   * inserts that follow, and an archive in flight is seen here once it commits.
   */
  private async lockProjects(...projectIds: string[]): Promise<void> {
    const { companyId } = currentTenant();
    await this.prisma.db.$queryRaw`
      SELECT "id" FROM "projects"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ANY(${projectIds}::uuid[])
      ORDER BY "id"
      FOR KEY SHARE`;
  }

  /** The transfer row for a receipt or a cancel: refused unless it is still in transit. */
  private async lockDispatched(id: string): Promise<LockedTransfer> {
    const transfer = await this.lockTransfer(id);
    if (transfer.status !== TransferStatus.DISPATCHED) {
      throw DomainException.conflict(ERROR_CODES.TRANSFER_NOT_IN_TRANSIT, { status: transfer.status });
    }
    return transfer;
  }

  /**
   * The transfer row, locked FOR UPDATE. First in the lock order,
   * before any item lock, so a concurrent receive and cancel serialise here and the second sees the
   * first's status. `$queryRaw` is not rewritten by the tenancy extension, so the company is stated;
   * RLS applies as well, so a foreign id is NOT_FOUND.
   */
  private async lockTransfer(id: string): Promise<LockedTransfer> {
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<LockedTransfer[]>`
      SELECT "id", "status"::text AS status, "fromProjectId", "toProjectId", "occurredAt", "receivedAt"
      FROM "transfers"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ${id}::uuid
      FOR UPDATE`;
    const transfer = rows[0];
    if (!transfer) throw DomainException.notFound('transfer');
    return transfer;
  }

  /**
   * Each line's unit cost, read under the item locks: a concurrent write at the source can move it (D-018), and only the
   * lock makes the value read here the one the TRANSFER_IN keeps.
   */
  private async lineCosts(transferId: string): Promise<Map<string, Prisma.Decimal | null>> {
    const lines = await this.prisma.db.transferLine.findMany({ where: { transferId }, select: { id: true, unitCost: true } });
    return new Map(lines.map((l) => [l.id, l.unitCost]));
  }

  /** One TRANSFER_IN of a line, at the line's unit cost and tied to its TRANSFER_OUT. The caller recomputes the ledger. */
  private async insertReceived(
    projectId: string,
    line: { id: string; itemId: string; qty: string },
    costs: ReadonlyMap<string, Prisma.Decimal | null>,
    occurredAt: Date,
  ): Promise<string> {
    const unitCost = costs.get(line.id) ?? null;
    if (unitCost === null) throw new Error(`transfer line ${line.id} has no unit cost after dispatch`);
    const out = await this.liveOut(line.id);
    const { id } = await this.movements.insertMovement(
      MovementType.TRANSFER_IN,
      MovementDirection.IN,
      { projectId, itemId: line.itemId, qty: line.qty, occurredAt },
      { transferLineId: line.id, sourceUnitCost: unitCost.toString(), sourceMovementId: out },
      { skipActiveCheck: true },
    );
    return id;
  }

  /** A line's live TRANSFER_OUT: found by (transferLineId, type, voided = false). */
  private async liveOut(transferLineId: string): Promise<string> {
    const out = await this.prisma.db.movement.findFirst({
      where: { transferLineId, type: MovementType.TRANSFER_OUT, voided: false },
      select: { id: true },
    });
    if (!out) throw new Error(`transfer line ${transferLineId} has no live TRANSFER_OUT`);
    return out.id;
  }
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
