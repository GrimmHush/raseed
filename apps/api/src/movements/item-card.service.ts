import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CustomFieldEntity,
  ERROR_CODES,
  EditRequestStatus,
  MovementType,
  ProjectStatus,
  dec,
  zonedDayBounds,
  type Decimal,
  type CurrencyValue,
  type ItemCardQuery,
  type StockBalanceQuery,
} from '@raseed/shared';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { ItemsService } from '../catalog/items.service';
import { cursorInstant } from '../common/cursor-instant';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { callerLocale } from '../reports/caller-locale';
import { itemCardReport } from '../reports/pdf/item-card.view';
import type { PrintableReport } from '../reports/pdf/report.template';
import { assertWithinLimit } from '../reports/reports.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { compareMovements, type MovementOrderKey } from '../valuation/movement-order';
import { ZERO_STATE, balanceOf, replayFrom, type LedgerState, type ValuedMovement } from '../valuation/replay';
import {
  ValuationService,
  segmentContext,
  toEngine,
  type LedgerBound,
  type LedgerKey,
  type LedgerSegment,
  type SegmentRequest,
  type SegmentRow,
} from '../valuation/valuation.service';
import { actionsFor } from './movement-actions';
import { ZERO_BALANCE as ZERO, combineBalances as combine, inTransitQtyByItem, type Balance } from './stock-figures';

/** A page row: a ledger row of one project's segment, with that project. Only the page is read with its display columns. */
type PageRow = SegmentRow & { projectId: string };

/** One segment folded from its checkpoint (M24 Task 6). */
interface FoldedSegment {
  /** The state at the segment's `stateAt`: after the last contributing row of its tail, else the checkpoint's. */
  start: LedgerState;
  /** The rows after the tail, in ledger order. */
  after: SegmentRow[];
  /** The fold's valuation of every contributing row of the segment, by id. */
  valued: Map<string, ValuedMovement>;
  /** The rows of the segment after which the balance was below zero. */
  negative: Set<string>;
}

/**
 * Replays a segment from the checkpoint it resumes from, over its rows, with the VOID pairs that cross its edge.
 * The state at `stateAt` is read off K = 1 checkpoints: one after every contributing row, in ledger order, and the
 * tail's rows are the first `tailLength` of them.
 */
function foldSegment(segment: LedgerSegment): FoldedSegment {
  const initial = segment.from?.state ?? ZERO_STATE;
  const result = replayFrom(initial, toEngine(segment.rows), segmentContext(segment.rows, 1));
  const tail = new Set(segment.rows.slice(0, segment.tailLength).map((row) => row.id));
  let start = initial;
  for (const checkpoint of result.checkpoints) {
    if (!tail.has(checkpoint.id)) break;
    start = checkpoint.state;
  }
  return {
    start,
    after: segment.rows.slice(segment.tailLength),
    valued: new Map(result.movements.map((m) => [m.id, m])),
    negative: new Set(result.negativeAt),
  };
}

function balanceOfState(state: LedgerState): Balance {
  const { balanceQty, balanceAvgCost, balanceValue } = balanceOf(state);
  return { qty: balanceQty, avgCost: balanceAvgCost, value: balanceValue };
}

/** The balance across projects at one position: a project counts once some row of it has moved the balance. */
function combineStates(states: readonly LedgerState[]): Balance {
  return combine(states.filter((s) => s.rowsFolded > 0).map(balanceOfState));
}

const PAGE_SELECT = {
  id: true,
  type: true,
  direction: true,
  projectId: true,
  qty: true,
  unitPrice: true,
  unitCost: true,
  totalValue: true,
  pricePending: true,
  occurredAt: true,
  createdAt: true,
  // Where the 24h window starts for a correction's replacement (ruling R7); read only for `actionsFor`.
  editWindowFrom: true,
  docNo: true,
  supplier: true,
  expiryDate: true,
  block: true,
  floor: true,
  apartment: true,
  element: true,
  supervisor: true,
  reason: true,
  returnReason: true,
  returnNote: true,
  customFields: true,
  createdById: true,
  transferLineId: true,
  transferLine: { select: { transferId: true } },
  // The live VOID reversing this row carries the reason it is struck through (section 7.4).
  voidedBy: { where: { voided: false }, select: { reason: true } },
} satisfies Prisma.MovementSelect;


const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function balanceOut(b: Balance) {
  return { qty: b.qty.toString(), avgCost: b.avgCost.toString(), value: b.value.toString() };
}

/**
 * The position a page ended at, as an opaque string (the movement list's too, D-241). A position rather than an offset, so a
 * movement back-dated between two page requests moves rows around the cursor instead of
 * shifting every later page by one.
 */
export function encodeCursor(row: MovementOrderKey): string {
  return Buffer.from(JSON.stringify([row.occurredAt.toISOString(), row.createdAt.toISOString(), row.id])).toString('base64url');
}

export function decodeCursor(cursor: string): MovementOrderKey {
  try {
    const [occurredAt, createdAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    if (typeof occurredAt === 'string' && typeof createdAt === 'string' && typeof id === 'string' && UUID.test(id)) {
      const [occurred, created] = [cursorInstant(occurredAt), cursorInstant(createdAt)];
      if (occurred && created) return { id, occurredAt: occurred, createdAt: created };
    }
  } catch {
    // falls through to the refusal below
  }
  throw new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
    fields: [{ path: 'cursor', code: 'custom' }],
  });
}

/**
 * The item card (HANDOVER section 8.5) and the stock balance lookup. Read-only: valuation
 * comes from `ValuationService.readSegments` and the pure fold, never `recompute`, so a GET takes
 * no lock and writes nothing.
 *
 * The running balance is computed here, from the replay, because a client that accumulates a
 * paginated ledger gets page two wrong and section 13 keeps calculations off the client. Since M24
 * (Task 6, D-195) the card replays each project from its ledger checkpoints plus short tails, not
 * its whole ledger: the figures are the same, and `item_balances` is read only for the stamps that
 * say whether the checkpoints can be trusted, never for a figure.
 */
@Injectable()
export class ItemCardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly items: ItemsService,
    private readonly valuation: ValuationService,
    private readonly fields: CustomFieldsService,
  ) {}

  async card(itemId: string, query: ItemCardQuery) {
    const scope = await this.resolveScope(query.projectId);
    await this.items.get(itemId);

    // Which projects hold the item. Only the replay below reads the ledger itself, so every
    // row the walk sees is a row that was replayed: `runningBalance: null` means the row does
    // not move the balance, never that two reads disagreed.
    const projectIds = scope
      ? [scope]
      : (await this.prisma.db.movement.findMany({ where: { itemId }, select: { projectId: true }, distinct: ['projectId'] })).map(
          (r) => r.projectId,
        );

    // The window's days are the company's (D-024): `from` opens at the first instant of that day on
    // its wall clock and `to` closes at the last millisecond of its own day, so a DST day keeps its
    // true length.
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    const windowStart = query.from ? zonedDayBounds(query.from, timezone).start : null;
    const windowEnd = query.to ? zonedDayBounds(query.to, timezone).end : null;
    const after = query.cursor ? decodeCursor(query.cursor) : null;

    // The card's three positions (M24 Task 6, D-195), each a bound in ledger order:
    //  - the window's end: rows on or before `to`'s last millisecond, or every row;
    //  - the page's start: after the cursor, or before the window's first instant, whichever is later (a cursor that
    //    sorts before `from` is a page that starts at the window), or the ledger's start;
    //  - the opening: before the window's first instant, read as a segment of its own only when a cursor has moved
    //    the page past it.
    const until: LedgerBound = windowEnd ? { kind: 'BEFORE_DATE', date: new Date(windowEnd.getTime() + 1) } : { kind: 'END' };
    const beforeWindow: LedgerBound | null = windowStart ? { kind: 'BEFORE_DATE', date: windowStart } : null;
    // Newest first (D-222): the page is found from its end, then replayed forward from its oldest row like any other.
    const newest = query.order === 'desc' ? await this.newestRows({ itemId, projectIds, windowStart, windowEnd, before: after, limit: query.limit }) : null;
    const pageSize = newest ? newest.count : query.limit;
    const pageStart: LedgerBound = newest?.oldest
      ? { kind: 'BEFORE_ROW', key: newest.oldest }
      : after && !(windowStart && after.occurredAt < windowStart)
        ? { kind: 'AFTER_ROW', key: after }
        : (beforeWindow ?? { kind: 'START' });
    const requests: SegmentRequest[] = [
      // The page: its start state, then its first `limit + 1` rows, so the merge below can tell whether a next page exists.
      { stateAt: pageStart, rowsAfter: pageSize + 1, until },
      // The closing state: every row before the window's end.
      { stateAt: until, rowsAfter: 0, until },
      ...((after || newest) && beforeWindow ? [{ stateAt: beforeWindow, rowsAfter: 0, until: beforeWindow }] : []),
    ];

    // One project at a time, each from its own checkpoints, so nothing replays a whole ledger unless its checkpoints
    // are untrusted. The engine leaves voided rows and cancelled VOID pairs out of `valued`; they are still in the
    // segment's rows, which is how the card keeps them visible (section 7.4).
    const reads: { projectId: string; page: FoldedSegment; closing: FoldedSegment; opening: FoldedSegment | null }[] = [];
    for (const projectId of projectIds) {
      const [page, closing, opening] = (await this.readProject({ projectId, itemId }, requests)).map(foldSegment);
      reads.push({ projectId, page: page!, closing: closing!, opening: opening ?? null });
    }

    // Each project supplied its first `limit + 1` rows after the page's start, so the first `limit + 1` of the merge
    // are exactly the consolidated ledger's.
    const merged: PageRow[] = reads
      .flatMap(({ projectId, page }) => page.after.map((row) => ({ ...row, projectId })))
      .sort(compareMovements)
      .slice(0, pageSize + 1);
    const page = merged.slice(0, pageSize);
    const nextCursor = newest
      ? (newest.more && newest.oldest ? encodeCursor(newest.oldest) : null)
      : (merged.length > page.length ? encodeCursor(page[page.length - 1]!) : null);

    const valued = new Map<string, ValuedMovement>();
    const negative = new Set<string>();
    for (const read of reads) {
      for (const [id, m] of read.page.valued) valued.set(id, m);
      for (const id of read.page.negative) negative.add(id);
    }

    // The running balance: from each project's state at the page's start, a row that moves the balance replaces its
    // project's figure, and the consolidated balance after the row is the combination of every project's.
    const perProject = new Map<string, Balance>(
      reads.filter((r) => r.page.start.rowsFolded > 0).map((r) => [r.projectId, balanceOfState(r.page.start)]),
    );
    const running = new Map<string, Balance>();
    for (const row of page) {
      const v = valued.get(row.id);
      if (!v) continue;
      perProject.set(row.projectId, { qty: v.balanceQty, avgCost: v.balanceAvgCost, value: v.balanceValue });
      running.set(row.id, combine([...perProject.values()]));
    }

    // Without a cursor the page starts where the window does (or at the ledger's start, which is zero).
    const opening: Balance = !after && !newest
      ? combineStates(reads.map((r) => r.page.start))
      : beforeWindow
        ? combineStates(reads.map((r) => r.opening!.start))
        : ZERO;
    const closing = reads.map((r) => r.closing.start).filter((s) => s.rowsFolded > 0);
    const state = combineStates(closing);
    const pricePendingCount = closing.reduce((sum, s) => sum + s.pricePendingCount, 0);

    const detail = new Map(
      (await this.prisma.db.movement.findMany({ where: { id: { in: page.map((r) => r.id) } }, select: PAGE_SELECT })).map((m) => [m.id, m]),
    );

    // The actions are the reader's, now: the same `actionsFor` the void and correct paths enforce,
    // so a button the card shows is one the service accepts (D-020).
    const { role } = currentTenant();
    const userId = requireUserId();
    const now = new Date();

    const archived = new Set(
      (
        await this.prisma.db.project.findMany({
          where: { id: { in: [...new Set(page.map((r) => r.projectId))] }, status: ProjectStatus.ARCHIVED },
          select: { id: true },
        })
      ).map((p) => p.id),
    );

    const requested = new Set(
      (
        await this.prisma.db.editRequest.findMany({
          where: { movementId: { in: page.map((r) => r.id) }, status: EditRequestStatus.PENDING },
          select: { movementId: true },
        })
      ).map((r) => r.movementId),
    );

    const rows = page.map((row) => {
      const m = detail.get(row.id)!;
      const v = valued.get(row.id);
      const balance = running.get(row.id);
      // A live VOID row reverses its target even if the target's own flag was never set; the engine takes the union of
      // the two, so the card does too. `reversed` is worked out over the whole ledger, so a VOID on a later page counts.
      const voided = row.voided || row.reversed;
      const actions = actionsFor(
        {
          type: m.type,
          createdById: m.createdById,
          createdAt: m.createdAt,
          editWindowFrom: m.editWindowFrom,
          voided,
          transferLineId: m.transferLineId,
          projectArchived: archived.has(m.projectId),
        },
        { userId, role },
        now,
      );
      return {
        id: m.id,
        type: m.type,
        direction: m.direction,
        projectId: m.projectId,
        qty: m.qty.toString(),
        // Two different columns: `unitPrice` is what was entered (an opening balance's cost is
        // stored here), `unitCost` is what the replay valued the movement at.
        unitPrice: m.unitPrice === null ? null : m.unitPrice.toString(),
        unitCost: v ? v.unitCost.toString() : (m.unitCost?.toString() ?? null),
        totalValue: v ? v.totalValue.toString() : (m.totalValue?.toString() ?? null),
        pricePending: m.pricePending,
        occurredAt: m.occurredAt.toISOString(),
        docNo: m.docNo,
        supplier: m.supplier,
        // A @db.Date column: read back as UTC midnight, so its day is the first 10 characters, with no zone conversion.
        expiryDate: m.expiryDate === null ? null : m.expiryDate.toISOString().slice(0, 10),
        block: m.block,
        floor: m.floor,
        apartment: m.apartment,
        element: m.element,
        supervisor: m.supervisor,
        // The stored custom values, so a correction started from the card begins from them (D-035).
        customFields: m.customFields ?? null,
        // Struck through (section 7.4): reversed by a VOID. Not the same as `inBalance`, which
        // is also false for the VOID row that cancelled it.
        voided,
        voidReason: m.voidedBy[0]?.reason ?? null,
        reason: m.type === MovementType.VOID ? null : m.reason,
        returnReason: m.returnReason,
        returnNote: m.returnNote,
        transferId: m.transferLine?.transferId ?? null,
        inBalance: v !== undefined,
        // The ledger went below zero at this row: reported for the reader, not refused (section 14).
        negative: negative.has(row.id),
        runningBalance: balance ? balanceOut(balance) : null,
        // One request at a time (`edit_requests_one_pending`): a second is not offered while the first waits.
        actions: { ...actions, requestEdit: actions.requestEdit && !requested.has(m.id) },
        changeRequested: requested.has(m.id),
      };
    });

    return {
      rows: newest ? rows.reverse() : rows,
      // The window's opening position, so a card that starts mid-ledger does not read as starting at zero.
      openingBalance: balanceOut(opening),
      // Closing balance of the window, the same on every page.
      balance: { ...balanceOut(state), provisional: pricePendingCount > 0 },
      pricePendingCount,
      nextCursor,
    };
  }

  /**
   * The item card as the PDF prints it (D-033): the same scope, window and figures as `card`, every
   * row of the window from its start (the PDF is the whole window, so `cursor` and `limit` are not
   * read), refused with REPORT_TOO_LARGE above the report row cap (D-030). When refused, `count` is
   * a lower bound: the card is read only one row past the cap. Printed in the caller's stored language
   * (`callerLocale`); the company's zone and currency come back for the export's filename and workbook (M18 T5: read
   * here, so the controller holds no Prisma client).
   */
  async printable(
    itemId: string,
    query: ItemCardQuery,
    maxRows: number,
  ): Promise<{ report: PrintableReport; itemCode: string; timezone: string; currency: CurrencyValue }> {
    const { projectId, projectName } = await this.projects.resolveReadScope(query.projectId);
    const card = await this.card(itemId, { ...query, order: 'asc', cursor: undefined, limit: maxRows + 1 });
    assertWithinLimit(card.rows.length, maxRows);
    const item = await this.items.get(itemId);
    const { timezone, currency } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true, currency: true } });
    const locale = await callerLocale(this.prisma);
    const projectNames = new Map(
      (
        await this.prisma.db.project.findMany({
          where: { id: { in: [...new Set(card.rows.map((r) => r.projectId))] } },
          select: { id: true, name: true },
        })
      ).map((p) => [p.id, p.name]),
    );
    const report = itemCardReport({
      card,
      item,
      filters: { from: query.from ?? null, to: query.to ?? null, projectId, projectName },
      projectNames,
      customFields: await this.fields.listActive(CustomFieldEntity.MOVEMENT),
      locale,
      timezone,
      generatedAt: new Date().toISOString(),
    });
    return { report, itemCode: item.code, timezone, currency: currency as CurrencyValue };
  }

  async balance(query: StockBalanceQuery) {
    const scope = await this.resolveScope(query.projectId);
    await this.items.get(query.itemId);

    const rows = await this.prisma.db.itemBalance.findMany({
      where: { itemId: query.itemId, ...(scope ? { projectId: scope } : {}) },
      select: { qty: true, avgCost: true, value: true },
    });
    const pending = await this.prisma.db.movement.count({
      where: { itemId: query.itemId, pricePending: true, voided: false, ...(scope ? { projectId: scope } : {}) },
    });
    const total = combine(rows.map((r) => ({ qty: dec(r.qty.toString()), avgCost: dec(r.avgCost.toString()), value: dec(r.value.toString()) })));
    return { ...balanceOut(total), provisional: pending > 0, inTransitQty: (await this.inTransitQty(query.itemId, scope)).toString() };
  }

  /** The window's newest `limit` rows, or the newest before `before`: how many, the oldest of them, and whether older ones remain. */
  private async newestRows({ itemId, projectIds, windowStart, windowEnd, before, limit }: {
    itemId: string;
    projectIds: string[];
    windowStart: Date | null;
    windowEnd: Date | null;
    before: MovementOrderKey | null;
    limit: number;
  }): Promise<{ count: number; oldest: MovementOrderKey | null; more: boolean }> {
    const found = await this.prisma.db.movement.findMany({
      where: {
        itemId,
        projectId: { in: projectIds },
        occurredAt: { ...(windowStart ? { gte: windowStart } : {}), ...(windowEnd ? { lte: windowEnd } : {}) },
        ...(before
          ? {
              OR: [
                { occurredAt: { lt: before.occurredAt } },
                { occurredAt: before.occurredAt, createdAt: { lt: before.createdAt } },
                { occurredAt: before.occurredAt, createdAt: before.createdAt, id: { lt: before.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: { id: true, occurredAt: true, createdAt: true },
    });
    const rows = found.slice(0, limit);
    return { count: rows.length, oldest: rows.at(-1) ?? null, more: found.length > limit };
  }

  /** Section 7.5's in-transit quantity for one item (`inTransitQtyByItem` is the one definition). */
  private async inTransitQty(itemId: string, projectId: string | null): Promise<Decimal> {
    return (await inTransitQtyByItem(this.prisma.db, projectId, itemId)).get(itemId) ?? dec(0);
  }

  /**
   * One project's segments in one `readSegments` statement, so they share one snapshot. While a segment holds a return
   * whose issue sorts at or before its checkpoint, the whole call is made again with that segment's checkpoint moved
   * before the issue (`checkpointBefore`): the fold carries no issue costs (D-019), so the return must be replayed in
   * the same fold as its issue. `stateAt` is left alone, so the segment's tail and page rows do not move. Each round
   * moves a checkpoint strictly earlier, so the loop ends.
   */
  private async readProject(key: LedgerKey, requests: readonly SegmentRequest[]): Promise<LedgerSegment[]> {
    let current = requests;
    let segments = await this.valuation.readSegments(key, current);
    while (segments.some((segment) => segment.returnSourceBefore !== null)) {
      const found = segments;
      current = current.map((request, i) => {
        const source = found[i]!.returnSourceBefore;
        return source === null ? request : { ...request, checkpointBefore: { kind: 'BEFORE_ROW', key: source } };
      });
      segments = await this.valuation.readSegments(key, current);
    }
    return segments;
  }

  /** The project a read is limited to, or null for the consolidated view (`ProjectAccessService.resolveReadScope`, D-031). */
  private async resolveScope(projectId: string | undefined): Promise<string | null> {
    return (await this.projects.resolveReadScope(projectId)).projectId;
  }
}
