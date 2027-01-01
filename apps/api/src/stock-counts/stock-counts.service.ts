import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  MovementDirection,
  MovementType,
  ProjectStatus,
  Role,
  StockCountStatus,
  dayInZone,
  dec,
  type Decimal,
  type RoleValue,
  type SaveStockCountLinesInput,
  type StartStockCountInput,
  type StockCountLine,
  type StockCountLinesSaved,
  type StockCountListQuery,
  type StockCountPage,
  type StockCountReview,
  type StockCountStatusValue,
  type StockCountSummary,
  type StockCountView,
} from '@raseed/shared';
import { AuditService, decodeCursor, encodeCursor } from '../audit/audit.service';
import { isUniqueViolation } from '../catalog/catalog-errors';
import { ItemsService } from '../catalog/items.service';
import { DomainException } from '../common/errors/domain.exception';
import { staleWrite } from '../common/errors/stale-write';
import { MovementsService, type ImportedMovement } from '../movements/movements.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { callerLocale } from '../reports/caller-locale';
import type { PrintableReport } from '../reports/pdf/report.template';
import { exportFileName } from '../reports/pdf.renderer';
import { reportLabels, toLocale, type AuditActionCode } from '../reports/report-labels';
import { ReportLimits } from '../reports/report-limits';
import { assertWithinLimit } from '../reports/reports.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { ValuationService } from '../valuation/valuation.service';
import { adjustmentFor, differenceOf, reviewKeyOf } from './stock-count-figures';
import { stockCountSheet } from './stock-count-sheet.view';

/** The posting writes and revalues one ledger per difference: an import commit's budget (D-039), not the default 15 s. */
export const POST_TX_TIMEOUT_MS = 120_000;
/** The longest a save may have been on its way: the screen gives one up after a minute. A longer one is a clock that was set. */
const MAX_ON_ITS_WAY_MS = 120_000;
/** Lines per `createMany` when a count starts. */
const START_CHUNK = 1_000;

const COUNTERS: readonly RoleValue[] = [Role.STOREKEEPER, Role.STORES_MANAGER];

const REF = { select: { id: true, name: true } } as const;
const ITEM_REF = { select: { id: true, code: true, nameEn: true, nameAr: true, unit: true } } as const;

const SUMMARY_SELECT = {
  id: true,
  status: true,
  note: true,
  createdAt: true,
  postedAt: true,
  cancelledAt: true,
  project: { select: { id: true, name: true, status: true } },
  startedBy: REF,
  postedBy: REF,
  cancelledBy: REF,
} satisfies Prisma.StockCountSelect;

const LINE_SELECT = {
  id: true,
  countedQty: true,
  countedAt: true,
  version: true,
  item: ITEM_REF,
  countedBy: REF,
  adjustment: { select: { direction: true, qty: true, totalValue: true, voided: true } },
} satisfies Prisma.StockCountLineSelect;

type SummaryRow = Prisma.StockCountGetPayload<{ select: typeof SUMMARY_SELECT }>;
type LineRow = Prisma.StockCountLineGetPayload<{ select: typeof LINE_SELECT }>;

/** What the count's row lock returns: only what a change decides on. */
interface LockedCount {
  id: string;
  projectId: string;
  status: StockCountStatusValue;
  createdAt: Date;
}

function lineView(row: LineRow): StockCountLine {
  return {
    id: row.id,
    item: row.item,
    countedQty: row.countedQty?.toString() ?? null,
    countedAt: row.countedAt?.toISOString() ?? null,
    countedBy: row.countedBy,
    version: row.version,
    adjustment: row.adjustment && {
      direction: row.adjustment.direction,
      qty: row.adjustment.qty.toString(),
      value: row.adjustment.totalValue?.toString() ?? null,
      voided: row.adjustment.voided,
    },
  };
}

function summaryView(row: SummaryRow, tally: { counted: number; total: number }): StockCountSummary {
  return {
    id: row.id,
    project: { id: row.project.id, name: row.project.name },
    status: row.status,
    note: row.note,
    startedBy: row.startedBy,
    createdAt: row.createdAt.toISOString(),
    closedAt: (row.postedAt ?? row.cancelledAt)?.toISOString() ?? null,
    ...tally,
  };
}

/**
 * M38 (D-243): counting a project's stock and making the books agree with it.
 *
 * A line keeps the moment it was counted, so stock may go on moving: its difference is the count less what the ledger
 * held at that moment (`ValuationService.positionsAt`), worked out afresh at the review and again at the posting, as is
 * its value. The adjustments are dated at each line's count, so everything that moved later stays as it is.
 *
 * Every write runs inside the request transaction. Lock order, shared by all of them: the count's row, then the item
 * rows in ascending id (`lockItems`, the order `lockLedgers` uses). The row lock is what makes two posts, or a save and a
 * post, follow one another.
 *
 * Archiving a project leaves its open count as it is: nothing can be counted or posted there, and the count can only be
 * cancelled.
 */
@Injectable()
export class StockCountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly items: ItemsService,
    private readonly valuation: ValuationService,
    private readonly movements: MovementsService,
    private readonly audit: AuditService,
    private readonly limits: ReportLimits,
  ) {}

  /** The sheet is every item with a balance row in the project: a ledger with any movement has one (`ledgerQuantities`). */
  async start(input: StartStockCountInput): Promise<StockCountView> {
    const { projectId } = input;
    await this.projects.assertCanAccess(projectId);
    await this.projects.assertWritable(projectId);
    const open = await this.prisma.db.stockCount.findFirst({ where: { projectId, status: StockCountStatus.OPEN }, select: { id: true } });
    if (open) throw DomainException.conflict(ERROR_CODES.STOCK_COUNT_ALREADY_OPEN, { projectId });

    let id: string;
    try {
      ({ id } = await this.prisma.db.stockCount.create({
        data: tenantCreate<Prisma.StockCountUncheckedCreateInput>({ projectId, note: input.note || null, startedById: requireUserId() }),
        select: { id: true },
      }));
    } catch (error) {
      // Two starts at once: the stock_counts_one_open index lets one through. The code comes from the statement, not from
      // meta.target, which Postgres withholds from a role under RLS (D-004).
      if (isUniqueViolation(error)) throw DomainException.conflict(ERROR_CODES.STOCK_COUNT_ALREADY_OPEN, { projectId });
      throw error;
    }

    const stocked = await this.prisma.db.itemBalance.findMany({ where: { projectId }, select: { itemId: true } });
    for (let i = 0; i < stocked.length; i += START_CHUNK) {
      await this.prisma.db.stockCountLine.createMany({
        data: stocked.slice(i, i + START_CHUNK).map(({ itemId }) => tenantCreate<Prisma.StockCountLineUncheckedCreateInput>({ countId: id, itemId })),
      });
    }
    await this.record('STOCK_COUNT_STARTED', id, { projectId, items: stocked.length });
    return this.view(id);
  }

  async list(query: StockCountListQuery): Promise<StockCountPage> {
    const where: Prisma.StockCountWhereInput = { ...this.projects.scopeFilter() };
    if (query.cursor) {
      const after = decodeCursor(query.cursor);
      where.OR = [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }];
    }
    const rows = await this.prisma.db.stockCount.findMany({
      where,
      select: SUMMARY_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const tallies = await this.prisma.db.stockCountLine.groupBy({
      by: ['countId'],
      where: { countId: { in: page.map((r) => r.id) } },
      _count: { _all: true, countedQty: true },
    });
    const tallyOf = new Map(tallies.map((t) => [t.countId, { counted: t._count.countedQty, total: t._count._all }]));
    const last = page.at(-1);
    return {
      items: page.map((r) => summaryView(r, tallyOf.get(r.id) ?? { counted: 0, total: 0 })),
      nextCursor: rows.length > page.length && last ? encodeCursor({ at: last.createdAt, id: last.id }) : null,
    };
  }

  async detail(id: string): Promise<StockCountView> {
    await this.assertReachable(id);
    return this.view(id);
  }

  /** The blank sheet and its filename, with its audit row (O7, D-130). */
  async sheet(id: string, format: 'pdf' | 'xlsx'): Promise<{ report: PrintableReport; fileName: string }> {
    const { project, note } = await this.assertReachable(id);
    const max = this.limits.maxRows();
    const lines = await this.prisma.db.stockCountLine.findMany({
      where: { countId: id },
      select: { item: ITEM_REF },
      orderBy: [{ item: { code: 'asc' } }, { id: 'asc' }],
      take: max + 1,
    });
    assertWithinLimit(lines.length, max);
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    const generatedAt = new Date().toISOString();
    const report = stockCountSheet({ items: lines.map((l) => l.item), project, note, locale: await callerLocale(this.prisma), generatedAt });
    await this.record('STOCK_COUNT_SHEET_EXPORTED', id, { projectId: project.id, format, items: lines.length });
    return { report, fileName: exportFileName('stock-count', project.name, project.id, dayInZone(generatedAt, timezone), format) };
  }

  /** Any active item, or one the project already has stock of (stock on hand keeps an inactive item countable). */
  async addItem(id: string, itemId: string): Promise<StockCountLine> {
    const count = await this.lockOpen(id);
    await this.projects.assertWritable(count.projectId);
    const item = await this.items.get(itemId);
    const there = await this.prisma.db.stockCountLine.findFirst({ where: { countId: id, itemId }, select: LINE_SELECT });
    if (there) return lineView(there);
    if (!item.active) {
      const stocked = await this.prisma.db.itemBalance.findFirst({ where: { projectId: count.projectId, itemId }, select: { itemId: true } });
      if (!stocked) throw DomainException.conflict(ERROR_CODES.ITEM_INACTIVE, { itemId });
    }
    const line = await this.prisma.db.stockCountLine.create({
      data: tenantCreate<Prisma.StockCountLineUncheckedCreateInput>({ countId: id, itemId }),
      select: LINE_SELECT,
    });
    await this.record('STOCK_COUNT_SAVED', id, { projectId: count.projectId, addedItemId: itemId });
    return lineView(line);
  }

  /**
   * Saves counts, all or none. `countedAt` decides which movements the count is compared with. It is this server's time
   * less how long the save was on its way (`sentAt`) and the span the client says had passed by then (`countedAgoMs`), never
   * a client's own time of day, and never before the count was started. A line someone else saved since it was read refuses the batch (STALE_WRITE, naming those lines as
   * they are now); every writer of a line holds the count's row lock, so the versions compared here cannot move.
   */
  async saveLines(id: string, input: SaveStockCountLinesInput): Promise<StockCountLinesSaved> {
    // Before the lock: a save that waits its turn does not date its counts later.
    const now = Date.now();
    const onItsWay = input.sentAt === undefined ? 0 : now - Date.parse(input.sentAt);
    const sent = onItsWay > 0 && onItsWay <= MAX_ON_ITS_WAY_MS ? now - onItsWay : now;
    const count = await this.lockOpen(id);
    await this.projects.assertWritable(count.projectId);
    const lineIds = input.lines.map((l) => l.lineId);
    const where = { countId: id, id: { in: lineIds } };
    const before = new Map((await this.prisma.db.stockCountLine.findMany({ where, select: LINE_SELECT })).map((row) => [row.id, row]));
    if (before.size !== input.lines.length) throw DomainException.notFound('stockCountLine');
    const stale = input.lines.flatMap((l) => (before.get(l.lineId)!.version === l.version ? [] : [lineView(before.get(l.lineId)!)]));
    if (stale.length > 0) throw staleWrite(stale);

    const { companyId } = currentTenant();
    const qtys = input.lines.map((l) => l.countedQty ?? '');
    const moments = input.lines.map((l) => new Date(Math.max(sent - (l.countedAgoMs ?? 0), count.createdAt.getTime())).toISOString());
    await this.prisma.db.$executeRaw`
      UPDATE "stock_count_lines" AS l
      SET "countedQty" = NULLIF(v.qty, '')::numeric,
          "countedAt" = CASE WHEN v.qty = '' THEN NULL ELSE v.at END,
          "countedById" = CASE WHEN v.qty = '' THEN NULL ELSE ${requireUserId()}::uuid END,
          "version" = l."version" + 1
      FROM unnest(${lineIds}::uuid[], ${qtys}::text[], ${moments}::timestamp(3)[]) AS v(id, qty, at)
      WHERE l."companyId" = ${companyId}::uuid AND l."countId" = ${id}::uuid AND l."id" = v.id`;

    await this.record('STOCK_COUNT_SAVED', id, {
      projectId: count.projectId,
      lines: input.lines.map((l) => {
        const { item, countedQty } = before.get(l.lineId)!;
        return { itemId: item.id, from: countedQty?.toString() ?? null, to: l.countedQty };
      }),
    });
    const after = await this.prisma.db.stockCountLine.findMany({ where, select: LINE_SELECT });
    return { serverTime: new Date().toISOString(), lines: after.map(lineView) };
  }

  /** What posting would write, as of now. Takes no lock: `key` is what makes the posting notice anything that changed since. */
  async review(id: string): Promise<StockCountReview> {
    const count = await this.assertReachable(id);
    if (count.status !== StockCountStatus.OPEN) throw closed(count.status);
    const rows = await this.countedLines(id, count.project.id);
    let value: Decimal = dec(0);
    let differences = 0;
    const lines = rows.map((r) => {
      const difference = differenceOf(r);
      value = value.plus(r.value);
      if (!difference.isZero()) differences += 1;
      return {
        lineId: r.lineId,
        version: r.version,
        item: r.item,
        bookQty: r.book.toString(),
        countedQty: r.counted.toString(),
        countedAt: r.countedAt.toISOString(),
        difference: difference.toString(),
        value: r.value.toString(),
        enteredSince: r.enteredSince,
      };
    });
    const uncounted = await this.prisma.db.stockCountLine.count({ where: { countId: id, countedQty: null } });
    return { key: reviewKeyOf(rows), uncounted, differences, value: value.toString(), lines };
  }

  /**
   *  1. the count's row lock, then OPEN and the project writable;
   *  2. every counted item locked at once, then the differences worked out again under the locks;
   *  3. STOCK_COUNT_CHANGED unless they are the ones that were reviewed;
   *  4. one ADJUSTMENT per difference, dated at the line's count, all in one statement (`insertImportedMovements`, whose
   *     precondition steps 1 and 2 are). An item made inactive since is adjusted too: its stock is there, and was counted;
   *  5. every touched ledger revalued once. An adjustment out is held to a hand-made one's two rules: not more than is
   *     there now, and no new position below zero (D-016). Every item that fails is named, and nothing is written;
   *  6. each line's adjustment, the status and the audit rows.
   * Lines not counted are left alone.
   */
  async post(id: string, reviewKey: string): Promise<StockCountView> {
    const count = await this.lockOpen(id);
    const { projectId } = count;
    await this.projects.assertWritable(projectId);

    const counted = await this.prisma.db.stockCountLine.findMany({ where: { countId: id, countedQty: { not: null } }, select: { itemId: true } });
    await this.valuation.lockItems(counted.map((l) => l.itemId));
    const lines = await this.countedLines(id, projectId);
    if (reviewKeyOf(lines) !== reviewKey) throw DomainException.conflict(ERROR_CODES.STOCK_COUNT_CHANGED, { stockCountId: id });

    const reason = await this.reasonFor(count);
    const written: { lineId: string; itemId: string; itemCode: string; movementId: string; direction: string }[] = [];
    const short: { itemId: string; itemCode: string }[] = [];
    const rows: ImportedMovement[] = [];
    for (const line of lines) {
      const adjustment = adjustmentFor(line);
      if (adjustment === null) continue;
      const { id: itemId, code: itemCode } = line.item;
      const { direction, qty } = adjustment;
      if (direction === MovementDirection.OUT && line.now.lessThan(qty)) {
        short.push({ itemId, itemCode });
        continue;
      }
      const movementId = randomUUID();
      rows.push({ id: movementId, entry: { type: MovementType.ADJUSTMENT, input: { projectId, itemId, qty: qty.toString(), occurredAt: line.at, direction, reason } } });
      written.push({ lineId: line.lineId, itemId, itemCode, movementId, direction });
    }
    await this.movements.insertImportedMovements(rows, null);
    for (const { itemId, itemCode, movementId, direction } of written) {
      if (direction === MovementDirection.IN) {
        // Inbound: it can add no negative position (D-016's cheap half, as `MovementsService.create`).
        await this.valuation.recompute(projectId, itemId, { movementIds: [movementId] });
        continue;
      }
      try {
        await this.valuation.assertNoNewNegatives({ keys: [{ projectId, itemId }], insertedIds: [movementId], voidedIds: [], replaces: [] });
      } catch (error) {
        if (!(error instanceof DomainException) || error.code !== ERROR_CODES.INSUFFICIENT_STOCK) throw error;
        short.push({ itemId, itemCode });
      }
    }
    // Thrown after the loop so that every item is named; the request's transaction rolls back what was written.
    if (short.length > 0) throw DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, { projectId, items: short });

    await this.linkAdjustments(written);
    await this.prisma.db.stockCount.update({
      where: { id },
      data: { status: StockCountStatus.POSTED, postedAt: new Date(), postedById: requireUserId() },
      select: { id: true },
    });
    await this.movements.auditCreatedAll(written.map((w) => w.movementId));
    const found = written.filter((w) => w.direction === MovementDirection.IN).length;
    await this.record('STOCK_COUNT_POSTED', id, {
      projectId,
      counted: lines.length,
      adjustments: written.length,
      increased: found,
      decreased: written.length - found,
    });
    return this.view(id);
  }

  /** Writes nothing to the ledger. The one change an archived project's count still takes. */
  async cancel(id: string): Promise<StockCountView> {
    const count = await this.lockOpen(id);
    await this.prisma.db.stockCount.update({
      where: { id },
      data: { status: StockCountStatus.CANCELLED, cancelledAt: new Date(), cancelledById: requireUserId() },
      select: { id: true },
    });
    await this.record('STOCK_COUNT_CANCELLED', id, { projectId: count.projectId });
    return this.view(id);
  }

  /**
   * Every counted line, by item code, with its ledger at the moment it was counted and now. `at` is where its adjustment
   * goes: at the count, or after what the book already held then under a later date (a fast phone clock), since an
   * adjustment dated before that stock would find none to take, and no cost.
   */
  private async countedLines(id: string, projectId: string) {
    const rows = await this.prisma.db.stockCountLine.findMany({
      where: { countId: id, countedQty: { not: null } },
      select: { id: true, countedQty: true, countedAt: true, version: true, item: ITEM_REF },
      orderBy: [{ item: { code: 'asc' } }, { id: 'asc' }],
    });
    const positions = await this.valuation.positionsAt(projectId, rows.map((r) => ({ itemId: r.item.id, at: r.countedAt! })));
    const lines = rows.map((r) => {
      const { qty: book, last, now, enteredSince } = positions.get(r.item.id)!;
      const countedAt = r.countedAt!;
      return { lineId: r.id, version: r.version, item: r.item, counted: dec(r.countedQty!.toString()), countedAt, at: last !== null && last > countedAt ? last : countedAt, book, now, enteredSince };
    });
    const adjustments = lines.flatMap((line) => {
      const adjustment = adjustmentFor(line);
      return adjustment === null ? [] : [{ itemId: line.item.id, occurredAt: line.at, ...adjustment }];
    });
    const values = await this.valuation.adjustmentValues(projectId, adjustments);
    return lines.map((line) => {
      const worth = values.get(line.item.id) ?? dec(0);
      return { ...line, value: line.counted.lessThan(line.book) ? worth.negated() : worth };
    });
  }

  /** What the item card shows beside each adjustment: stored text, so in the company's own language, with the day the count began. */
  private async reasonFor(count: LockedCount): Promise<string> {
    const { defaultLocale, timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { defaultLocale: true, timezone: true } });
    return reportLabels(toLocale(defaultLocale)).words.countReason.replace('{date}', dayInZone(count.createdAt, timezone));
  }

  private async linkAdjustments(written: readonly { lineId: string; movementId: string }[]): Promise<void> {
    if (written.length === 0) return;
    const { companyId } = currentTenant();
    const lineIds = written.map((w) => w.lineId);
    const movementIds = written.map((w) => w.movementId);
    await this.prisma.db.$executeRaw`
      UPDATE "stock_count_lines" AS l
      SET "adjustmentMovementId" = v."movementId"
      FROM unnest(${lineIds}::uuid[], ${movementIds}::uuid[]) AS v(id, "movementId")
      WHERE l."companyId" = ${companyId}::uuid AND l."id" = v.id`;
  }

  /**
   * The count's row, locked FOR UPDATE, refused unless the caller reaches its project and it is OPEN. First in the lock
   * order, before any item. `$queryRaw` is not rewritten by the tenancy extension, so the company is stated; RLS applies
   * as well, so a foreign id is NOT_FOUND.
   */
  private async lockOpen(id: string): Promise<LockedCount> {
    const { companyId } = currentTenant();
    const [count] = await this.prisma.db.$queryRaw<LockedCount[]>`
      SELECT "id"::text AS id, "projectId"::text AS "projectId", "status"::text AS status, "createdAt"
      FROM "stock_counts"
      WHERE "companyId" = ${companyId}::uuid AND "id" = ${id}::uuid
      FOR UPDATE`;
    if (!count) throw DomainException.notFound('stockCount');
    await this.projects.assertCanAccess(count.projectId);
    if (count.status !== StockCountStatus.OPEN) throw closed(count.status);
    return count;
  }

  private async assertReachable(id: string) {
    const count = await this.prisma.db.stockCount.findFirst({ where: { id }, select: { status: true, note: true, project: REF } });
    if (!count) throw DomainException.notFound('stockCount');
    await this.projects.assertCanAccess(count.project.id);
    return count;
  }

  private async view(id: string): Promise<StockCountView> {
    const row = await this.prisma.db.stockCount.findUniqueOrThrow({
      where: { id },
      select: { ...SUMMARY_SELECT, lines: { select: LINE_SELECT, orderBy: [{ item: { code: 'asc' } }, { id: 'asc' }] } },
    });
    const { role } = currentTenant();
    const open = row.status === StockCountStatus.OPEN;
    const writable = open && row.project.status === ProjectStatus.ACTIVE;
    return {
      ...summaryView(row, { counted: row.lines.filter((l) => l.countedQty !== null).length, total: row.lines.length }),
      closedBy: row.postedBy ?? row.cancelledBy,
      canCount: writable && role !== null && COUNTERS.includes(role),
      canPost: writable && role === Role.STORES_MANAGER,
      canCancel: open && role === Role.STORES_MANAGER,
      serverTime: new Date().toISOString(),
      lines: row.lines.map(lineView),
    };
  }

  private record(action: AuditActionCode, entityId: string, after: Prisma.InputJsonObject): Promise<void> {
    return this.audit.record({ action, entity: 'StockCount', entityId, after });
  }
}

function closed(status: StockCountStatusValue): DomainException {
  return DomainException.conflict(ERROR_CODES.STOCK_COUNT_CLOSED, { status });
}
