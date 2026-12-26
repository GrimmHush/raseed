import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AlertType,
  MovementType,
  ProjectStatus,
  Role,
  TRANSFER_SHORT_ALERT_DAYS,
  TransferStatus,
  URGENT_ALERT_TYPES,
  addDays,
  dayInZone,
  zonedDayBounds,
  type AlertTypeValue,
} from '@raseed/shared';
import { EditRequestsService } from '../edit-requests/edit-requests.service';
import { EFFECTIVE_MIN_QTY_SQL } from '../item-settings/item-settings.service';
import { PlansService } from '../plans/plans.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant } from '../tenancy/tenant-context';
import { discrepancy } from '../transfers/transfers.service';
import { AlertsClock } from './alerts.clock';

export interface Alert {
  type: AlertTypeValue;
  projectId: string | null;
  projectName: string | null;
  itemId?: string;
  itemCode?: string;
  itemNameEn?: string | null;
  itemNameAr?: string | null;
  transferId?: string;
  movementId?: string;
  planLineId?: string;
  qty?: string;
  threshold?: string;
  date?: string;
  value?: string;
}

interface ItemRef {
  id: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
}

interface ItemRow {
  projectId: string;
  itemId: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  qty: Prisma.Decimal;
}

interface MinQtyRow extends ItemRow {
  minQty: Prisma.Decimal;
}

interface ExpiryRow extends ItemRow {
  movementId: string;
  date: string;
  expired: boolean;
}

const TYPE_ORDER: readonly AlertTypeValue[] = Object.values(AlertType);

function itemFields(item: ItemRef) {
  return { itemId: item.id, itemCode: item.code, itemNameEn: item.nameEn, itemNameAr: item.nameAr };
}

/**
 * What an urgent alert is about, as a short opaque id: the same alert has the same id on every read, so a client can tell
 * a new one from one it has shown (D-223). Alerts are derived and have no id of their own.
 */
function urgentId(a: Alert): string {
  const parts = [a.type, a.projectId, a.itemId, a.transferId, a.movementId, a.planLineId];
  return createHash('sha256').update(parts.map((part) => part ?? '').join('|')).digest('base64url').slice(0, 12);
}

/** Type order, then project, then item code; then the day and the row's own id, so equal keys never swap. */
function compare(a: Alert, b: Alert): number {
  const keys = (x: Alert) => [
    String(TYPE_ORDER.indexOf(x.type)).padStart(2, '0'),
    x.projectName ?? '',
    x.projectId ?? '',
    x.itemCode ?? '',
    x.date ?? '',
    x.movementId ?? x.transferId ?? x.planLineId ?? '',
  ];
  const ka = keys(a);
  const kb = keys(b);
  for (let i = 0; i < ka.length; i += 1) {
    if (ka[i]! < kb[i]!) return -1;
    if (ka[i]! > kb[i]!) return 1;
  }
  return 0;
}

/**
 * The alerts engine (HANDOVER 7.8, D-027). Every alert is derived on read from the records that
 * cause it and is never stored, so it disappears when its cause does. Each rule is one query,
 * scoped by `ProjectAccessService.scopeFilter()`: a scoped role sees its home project's alerts, a
 * company-wide role every project's. Every day is a day in the company's timezone (D-024),
 * counted from `AlertsClock.now()`.
 *
 * Runs on the tenant-scoped client inside the request transaction, so RLS applies to every table,
 * including the per-project minimums `EFFECTIVE_MIN_QTY_SQL` reads; the raw queries also carry an
 * explicit companyId on every table they join, as every raw read here does.
 */
@Injectable()
export class AlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly plans: PlansService,
    private readonly editRequests: EditRequestsService,
    private readonly clock: AlertsClock,
  ) {}

  async list(): Promise<{ alerts: Alert[]; counts: Record<AlertTypeValue, number>; urgent: string[] }> {
    const { role } = currentTenant();
    const { projectId: scope } = this.projects.scopeFilter();
    const company = await this.prisma.db.company.findFirstOrThrow({
      select: { timezone: true, expiryAlertDays: true, transferOverdueDays: true },
    });
    const tz = company.timezone;
    const today = dayInZone(this.clock.now(), tz);
    // Names for every project an alert can name: a transfer's other end may lie outside the scope.
    const projects = await this.prisma.db.project.findMany({ select: { id: true, name: true, status: true, storekeeperCanEnterPrices: true } });
    const names = new Map(projects.map((p) => [p.id, p.name]));
    // Ruling M3a-R5: an archived project takes no receipt, issue or price, so its stock, expiry,
    // plan and price alerts could never clear. Those four rules read ACTIVE projects only.
    const active = new Set(projects.filter((p) => p.status === ProjectStatus.ACTIVE).map((p) => p.id));
    const project = (id: string) => ({ projectId: id, projectName: names.get(id) ?? null });
    const fromRow = (r: ItemRow) => ({
      ...project(r.projectId),
      ...itemFields({ id: r.itemId, code: r.code, nameEn: r.nameEn, nameAr: r.nameAr }),
      qty: r.qty.toString(),
    });

    const alerts: Alert[] = [];
    for (const r of await this.minQty(scope)) {
      alerts.push({ type: AlertType.MIN_QTY, ...fromRow(r), threshold: r.minQty.toString() });
    }
    for (const r of await this.expiry(scope, today, addDays(today, company.expiryAlertDays))) {
      alerts.push({ type: r.expired ? AlertType.EXPIRED : AlertType.EXPIRY_SOON, ...fromRow(r), movementId: r.movementId, date: r.date });
    }
    for (const line of await this.plans.linesWithActuals(scope)) {
      if (!active.has(line.projectId) || line.actual.lessThan(line.planned)) continue;
      alerts.push({
        type: line.actual.greaterThan(line.planned) ? AlertType.PLAN_EXCEEDED : AlertType.PLAN_REACHED,
        ...project(line.projectId),
        ...itemFields(line.item),
        planLineId: line.planLineId,
        qty: line.actual.toString(),
        threshold: line.planned.toString(),
      });
    }
    // Overdue: dispatched on or before (today − transferOverdueDays), i.e. up to that day's last instant.
    for (const t of await this.overdueTransfers(scope, zonedDayBounds(addDays(today, -company.transferOverdueDays), tz).end)) {
      alerts.push({ type: AlertType.TRANSFER_OVERDUE, ...project(t.toProjectId), transferId: t.id, date: dayInZone(t.occurredAt, tz) });
    }
    // Short: received on or after (today − TRANSFER_SHORT_ALERT_DAYS), from that day's first instant.
    for (const t of await this.shortTransfers(scope, zonedDayBounds(addDays(today, -TRANSFER_SHORT_ALERT_DAYS), tz).start)) {
      alerts.push({
        type: AlertType.TRANSFER_SHORT,
        ...project(t.toProjectId),
        transferId: t.id,
        date: dayInZone(t.receivedAt, tz),
        value: t.value,
      });
    }
    // D-218: a storekeeper hears of a missing price only where they may enter it (section 4); the others always may.
    const mayPrice = new Set(projects.filter((p) => role !== Role.STOREKEEPER || p.storekeeperCanEnterPrices).map((p) => p.id));
    for (const m of await this.pricePending(scope)) {
      if (!mayPrice.has(m.projectId)) continue;
      alerts.push({
        type: AlertType.PRICE_PENDING,
        ...project(m.projectId),
        ...itemFields(m.item),
        movementId: m.id,
        qty: m.qty.toString(),
        date: dayInZone(m.occurredAt, tz),
      });
    }
    if (role === Role.STORES_MANAGER) {
      const { count } = await this.editRequests.pendingCount();
      if (count > 0) alerts.push({ type: AlertType.EDIT_REQUESTS_PENDING, projectId: null, projectName: null, qty: String(count) });
    }
    if (role === Role.STOREKEEPER) {
      const count = await this.editRequests.unseenDecisionCount();
      if (count > 0) alerts.push({ type: AlertType.EDIT_REQUESTS_DECIDED, projectId: null, projectName: null, qty: String(count) });
    }

    alerts.sort(compare);
    const counts = Object.fromEntries(TYPE_ORDER.map((type) => [type, 0])) as Record<AlertTypeValue, number>;
    for (const alert of alerts) counts[alert.type] += 1;
    const urgent = alerts.filter((alert) => URGENT_ALERT_TYPES.includes(alert.type)).map(urgentId);
    return { alerts, counts, urgent };
  }

  /**
   * Balance at or below the effective minimum, for active items whose minimum is above 0 (ruling H-R2: a
   * minimum of 0 means no minimum alert; NULL > 0 is not true, so no minimum raises nothing either).
   */
  private minQty(projectId: string | undefined): Promise<MinQtyRow[]> {
    const { companyId } = currentTenant();
    const forProject = projectId === undefined ? Prisma.empty : Prisma.sql`AND b."projectId" = ${projectId}::uuid`;
    return this.prisma.db.$queryRaw<MinQtyRow[]>`
      SELECT b."projectId", b."itemId", i."code", i."nameEn", i."nameAr", b."qty", ${EFFECTIVE_MIN_QTY_SQL} AS "minQty"
      FROM "item_balances" b
      JOIN "items" i ON i."companyId" = b."companyId" AND i."id" = b."itemId"
      JOIN "projects" p ON p."companyId" = b."companyId" AND p."id" = b."projectId" AND p."status" = 'ACTIVE'
      LEFT JOIN "project_item_settings" pis
        ON pis."companyId" = b."companyId" AND pis."projectId" = b."projectId" AND pis."itemId" = b."itemId"
      WHERE b."companyId" = ${companyId}::uuid ${forProject}
        AND i."active" = true
        AND ${EFFECTIVE_MIN_QTY_SQL} > 0
        AND b."qty" <= ${EFFECTIVE_MIN_QTY_SQL}`;
  }

  /**
   * Live receipts of expiry-tracked items expiring on or before `limitDay`, in ACTIVE projects, while
   * some of the receipt may still be on hand. The stored expiry is a calendar day, so it compares
   * with company days as a date.
   *
   * "May still be on hand" is a FIFO approximation (ruling M3a-R11; lots are not modelled): the
   * project's balance of the item exceeds the summed quantity of its live RECEIPT rows that come
   * AFTER this receipt in the ledger order (occurredAt, then createdAt, then id). Once later receipts
   * cover the whole balance, FIFO says this one has gone out and the alert clears, so an expiry
   * alert does not stay up forever on stock long since used.
   */
  private expiry(projectId: string | undefined, today: string, limitDay: string): Promise<ExpiryRow[]> {
    const { companyId } = currentTenant();
    const forProject = projectId === undefined ? Prisma.empty : Prisma.sql`AND m."projectId" = ${projectId}::uuid`;
    return this.prisma.db.$queryRaw<ExpiryRow[]>`
      SELECT m."id" AS "movementId", m."projectId", m."itemId", i."code", i."nameEn", i."nameAr", m."qty",
        to_char(m."expiryDate", 'YYYY-MM-DD') AS "date",
        (m."expiryDate" < ${today}::date) AS "expired"
      FROM "movements" m
      JOIN "items" i ON i."companyId" = m."companyId" AND i."id" = m."itemId"
      JOIN "projects" p ON p."companyId" = m."companyId" AND p."id" = m."projectId" AND p."status" = 'ACTIVE'
      JOIN "item_balances" b ON b."companyId" = m."companyId" AND b."projectId" = m."projectId" AND b."itemId" = m."itemId"
      WHERE m."companyId" = ${companyId}::uuid ${forProject}
        AND m."type" = 'RECEIPT' AND m."voided" = false
        AND i."tracksExpiry" = true
        AND m."expiryDate" IS NOT NULL AND m."expiryDate" <= ${limitDay}::date
        AND b."qty" > COALESCE((
          SELECT sum(l."qty") FROM "movements" l
          WHERE l."companyId" = m."companyId" AND l."projectId" = m."projectId" AND l."itemId" = m."itemId"
            AND l."type" = 'RECEIPT' AND l."voided" = false
            AND (l."occurredAt", l."createdAt", l."id") > (m."occurredAt", m."createdAt", m."id")
        ), 0)`;
  }

  private overdueTransfers(projectId: string | undefined, dispatchedBy: Date) {
    return this.prisma.db.transfer.findMany({
      where: { status: TransferStatus.DISPATCHED, occurredAt: { lte: dispatchedBy }, ...this.reach(projectId) },
      select: { id: true, toProjectId: true, occurredAt: true },
    });
  }

  /** Received transfers with a short line; the value is the transfer read model's discrepancy (D-022). */
  private async shortTransfers(projectId: string | undefined, receivedFrom: Date) {
    const rows = await this.prisma.db.transfer.findMany({
      where: {
        status: { in: [TransferStatus.RECEIVED, TransferStatus.PARTIALLY_RECEIVED] },
        receivedAt: { gte: receivedFrom },
        ...this.reach(projectId),
      },
      select: { id: true, toProjectId: true, receivedAt: true, lines: { select: { sentQty: true, receivedQty: true, unitCost: true } } },
    });
    return rows.flatMap((t) => {
      const d = discrepancy(t.lines);
      if (!d.hasDiscrepancy || t.receivedAt === null) return [];
      return [{ id: t.id, toProjectId: t.toProjectId, receivedAt: t.receivedAt, value: d.discrepancyValue }];
    });
  }

  private pricePending(projectId: string | undefined) {
    return this.prisma.db.movement.findMany({
      where: {
        type: MovementType.RECEIPT,
        pricePending: true,
        voided: false,
        project: { status: ProjectStatus.ACTIVE },
        ...(projectId === undefined ? {} : { projectId }),
      },
      select: { id: true, projectId: true, qty: true, occurredAt: true, item: { select: { id: true, code: true, nameEn: true, nameAr: true } } },
    });
  }

  /** A scoped role reaches a transfer from either end, as the transfers list does. */
  private reach(projectId: string | undefined): Prisma.TransferWhereInput {
    return projectId === undefined ? {} : { OR: [{ fromProjectId: projectId }, { toProjectId: projectId }] };
  }
}
