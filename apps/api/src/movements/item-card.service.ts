import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  MovementType,
  ProjectStatus,
  dec,
  zonedDayBounds,
  type Decimal,
  type CurrencyValue,
  type ItemCardQuery,
  type StockBalanceQuery,
} from '@raseed/shared';
import { ItemsService } from '../catalog/items.service';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { callerLocale } from '../reports/caller-locale';
import { itemCardReport } from '../reports/pdf/item-card.view';
import type { PrintableReport } from '../reports/pdf/report.template';
import { assertWithinLimit } from '../reports/reports.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { compareMovements, type MovementOrderKey } from '../valuation/movement-order';
import type { ValuedMovement } from '../valuation/replay';
import { ValuationService, type ProjectedLedger } from '../valuation/valuation.service';
import { actionsFor } from './movement-actions';
import { ZERO_BALANCE as ZERO, combineBalances as combine, inTransitQtyByItem, type Balance } from './stock-figures';

type LedgerRowShape = ProjectedLedger['rows'][number];

/**
 * What the walk over the whole ledger needs. The ledger is read in full (the running balance
 * depends on every earlier row) but only the requested page is read with its display columns.
 */
type WalkRow = Pick<LedgerRowShape, 'id' | 'type' | 'voided' | 'voidsMovementId' | 'pricePending' | 'occurredAt' | 'createdAt'> & {
  projectId: string;
};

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
  customFields: true,
  createdById: true,
  transferLineId: true,
  transferLine: { select: { transferId: true } },
  // The live VOID reversing this row carries the reason it is struck through (section 7.4).
  voidedBy: { where: { voided: false }, select: { reason: true } },
  replacedBy: { select: { id: true } },
} satisfies Prisma.MovementSelect;


const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function balanceOut(b: Balance) {
  return { qty: b.qty.toString(), avgCost: b.avgCost.toString(), value: b.value.toString() };
}

/**
 * The position a page ended at, as an opaque string. A position rather than an offset, so a
 * movement back-dated between two page requests moves rows around the cursor instead of
 * shifting every later page by one.
 */
function encodeCursor(row: WalkRow): string {
  return Buffer.from(JSON.stringify([row.occurredAt.toISOString(), row.createdAt.toISOString(), row.id])).toString('base64url');
}

function decodeCursor(cursor: string): MovementOrderKey {
  try {
    const [occurredAt, createdAt, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    if (typeof occurredAt === 'string' && typeof createdAt === 'string' && typeof id === 'string' && UUID.test(id)) {
      const key = { id, occurredAt: new Date(occurredAt), createdAt: new Date(createdAt) };
      if (!Number.isNaN(key.occurredAt.getTime()) && !Number.isNaN(key.createdAt.getTime())) return key;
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
 * comes from `ValuationService.project`, never `recompute`, so a GET takes no lock and writes
 * nothing.
 *
 * The running balance is computed here, from the replay, because a client that accumulates a
 * paginated ledger gets page two wrong and section 13 keeps calculations off the client.
 */
@Injectable()
export class ItemCardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly items: ItemsService,
    private readonly valuation: ValuationService,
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
    const valued = new Map<string, ValuedMovement>();
    const negative = new Set<string>();
    const walk: WalkRow[] = [];
    for (const projectId of projectIds) {
      // One replay per project, each the same read-only projection. The engine omits voided rows
      // and cancelled VOID pairs from `movements`; they are still in `rows`, which is how the
      // card keeps them visible (section 7.4).
      const result = await this.valuation.project(projectId, itemId);
      for (const m of result.movements) valued.set(m.id, m);
      for (const id of result.negativeAt) negative.add(id);
      for (const r of result.rows) walk.push({ ...r, projectId });
    }
    walk.sort(compareMovements);

    // The window's days are the company's (D-024): `from` opens at the first instant of that day on
    // its wall clock and `to` closes at the last millisecond of its own day, so a DST day keeps its
    // true length.
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    const windowStart = query.from ? zonedDayBounds(query.from, timezone).start : null;
    const windowEnd = query.to ? zonedDayBounds(query.to, timezone).end : null;

    // A live VOID row reverses its target even if the target's own flag was never set; the
    // engine takes the union of the two, so the card does too.
    const voidTargets = new Set(
      walk.filter((r) => !r.voided && r.type === MovementType.VOID && r.voidsMovementId !== null).map((r) => r.voidsMovementId!),
    );

    const perProject = new Map<string, Balance>();
    const running = new Map<string, Balance>();
    let state: Balance = ZERO;
    let opening: Balance = ZERO;
    let pricePendingCount = 0;
    const inWindow: WalkRow[] = [];

    for (const row of walk) {
      // Ordered by occurredAt, so the first row past the window ends the walk and `state` is the closing balance.
      if (windowEnd && row.occurredAt > windowEnd) break;
      const v = valued.get(row.id);
      if (v) {
        if (row.pricePending) pricePendingCount += 1;
        perProject.set(row.projectId, { qty: v.balanceQty, avgCost: v.balanceAvgCost, value: v.balanceValue });
        state = combine([...perProject.values()]);
        running.set(row.id, state);
      }
      if (windowStart && row.occurredAt < windowStart) opening = state;
      else inWindow.push(row);
    }

    const after = query.cursor ? decodeCursor(query.cursor) : null;
    const remaining = after ? inWindow.filter((r) => compareMovements(r, after) > 0) : inWindow;
    const page = remaining.slice(0, query.limit);
    const nextCursor = remaining.length > page.length ? encodeCursor(page[page.length - 1]!) : null;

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

    const rows = page.map((row) => {
      const m = detail.get(row.id)!;
      const v = valued.get(row.id);
      const balance = running.get(row.id);
      const voided = row.voided || voidTargets.has(row.id);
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
        createdAt: m.createdAt.toISOString(),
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
        replacedBy: m.replacedBy[0]?.id ?? null,
        transferId: m.transferLine?.transferId ?? null,
        createdById: m.createdById,
        inBalance: v !== undefined,
        // The ledger went below zero at this row: reported for the reader, not refused (section 14).
        negative: negative.has(row.id),
        runningBalance: balance ? balanceOut(balance) : null,
        actions: actionsFor(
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
        ),
      };
    });

    return {
      rows,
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
    const card = await this.card(itemId, { ...query, cursor: undefined, limit: maxRows + 1 });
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

  /** Section 7.5's in-transit quantity for one item (`inTransitQtyByItem` is the one definition). */
  private async inTransitQty(itemId: string, projectId: string | null): Promise<Decimal> {
    return (await inTransitQtyByItem(this.prisma.db, projectId, itemId)).get(itemId) ?? dec(0);
  }

  /** The project a read is limited to, or null for the consolidated view (`ProjectAccessService.resolveReadScope`, D-031). */
  private async resolveScope(projectId: string | undefined): Promise<string | null> {
    return (await this.projects.resolveReadScope(projectId)).projectId;
  }
}
