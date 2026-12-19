import { Injectable } from '@nestjs/common';
import { ACTIVATION, DASHBOARD_MOVER_DAYS, MovementType, ProjectStatus, addDays, dayInZone, dec, zonedDayBounds, type Decimal, type DashboardMover, type DashboardQuery, type DashboardResponse, type DashboardSetup } from '@raseed/shared';
import { AlertsService } from '../alerts/alerts.service';
import { activationMovementWhere } from '../metrics/activation';
import { inTransitValue, issuedByItem, pricesPending } from '../movements/stock-figures';
import { PrismaService } from '../prisma/prisma.service';

const TOP = 10;
const BOTTOM = 10;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The dashboard (HANDOVER 8.3, D-034): company-wide figures, every one read from what already
 * computes it. Stock value is the sum of `item_balances` (the stock on hand report's source),
 * movers come from the same issue read as the movers report, the alert count is the total of
 * `AlertsService.list()`, in-transit value is `inTransitValue`. Only company-wide roles reach it
 * (the controller), so no figure is project-scoped.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: AlertsService,
  ) {}

  async get(query: DashboardQuery = {}): Promise<DashboardResponse> {
    const db = this.prisma.db;
    const { id: companyId, timezone, createdAt, version } = await db.company.findFirstOrThrow({ select: { id: true, timezone: true, createdAt: true, version: true } });

    // Value per project: every active project, plus an archived one that still holds stock.
    const [projects, balances] = await Promise.all([
      db.project.findMany({ select: { id: true, name: true, status: true } }),
      db.itemBalance.groupBy({ by: ['projectId'], _sum: { value: true } }),
    ]);
    const valueOf = new Map(balances.map((b) => [b.projectId, dec(b._sum.value?.toString() ?? 0)]));
    const valueByProject = projects
      .filter((p) => p.status === ProjectStatus.ACTIVE || !(valueOf.get(p.id) ?? dec(0)).isZero())
      .sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id))
      .map((p) => ({ projectId: p.id, name: p.name, value: (valueOf.get(p.id) ?? dec(0)).toString() }));
    const totalStockValue = [...valueOf.values()].reduce((s: Decimal, v) => s.plus(v), dec(0));

    // Movers: the last DASHBOARD_MOVER_DAYS company days, today included, or (M23 T9, ruling 10) the company days the
    // caller named, the `to` day whole. Only the movers read the window; every other figure is "now". The answer echoes it.
    const today = dayInZone(new Date(), timezone);
    const moversFrom = query.from ?? addDays(today, -(DASHBOARD_MOVER_DAYS - 1));
    const moversTo = query.to ?? today;
    const { start } = zonedDayBounds(moversFrom, timezone);
    const { end } = zonedDayBounds(moversTo, timezone);
    const issued = new Map((await issuedByItem(db, null, start, end)).map((r) => [r.itemId, dec(r.issuedQty.toString())]));
    const stock = await db.itemBalance.groupBy({ by: ['itemId'], _sum: { qty: true } });
    const stocked = stock.filter((s) => dec(s._sum.qty?.toString() ?? 0).greaterThan(0)).map((s) => s.itemId);
    const ids = [...new Set([...issued.keys(), ...stocked])];
    const items = ids.length
      ? await db.item.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, nameEn: true, nameAr: true, unit: true } })
      : [];
    const mover = (i: (typeof items)[number]): DashboardMover & { qty: Decimal } => {
      const qty = issued.get(i.id) ?? dec(0);
      return { itemId: i.id, code: i.code, nameEn: i.nameEn, nameAr: i.nameAr, unit: i.unit, issuedQty: qty.toString(), qty };
    };
    // Top: most issued first (issued at all). Bottom: items with stock, least issued first, never one already on top.
    const top = items
      .map(mover)
      .filter((m) => m.qty.greaterThan(0))
      .sort((a, b) => b.qty.comparedTo(a.qty) || compare(a.code, b.code) || compare(a.itemId, b.itemId))
      .slice(0, TOP);
    const onTop = new Set(top.map((m) => m.itemId));
    const stockedSet = new Set(stocked);
    const bottom = items
      .filter((i) => stockedSet.has(i.id) && !onTop.has(i.id))
      .map(mover)
      .sort((a, b) => a.qty.comparedTo(b.qty) || compare(a.code, b.code) || compare(a.itemId, b.itemId))
      .slice(0, BOTTOM);
    const plain = ({ qty: _qty, ...m }: DashboardMover & { qty: Decimal }): DashboardMover => m;

    const { counts } = await this.alerts.list();
    return {
      totalStockValue: totalStockValue.toString(),
      valueByProject,
      topMovers: top.map(plain),
      bottomMovers: bottom.map(plain),
      openAlertsCount: Object.values(counts).reduce((s, n) => s + n, 0),
      inTransitValue: (await inTransitValue(db, null)).toString(),
      provisional: await pricesPending(db, null),
      setup: await this.setup(companyId, createdAt, version),
      moversFrom,
      moversTo,
    };
  }

  /**
   * M18 Task 9 (audit-21 items 3 and 6, D-173): the setup checklist's facts, read from what the steps write.
   * - `companySaved`: the settings were saved at least once. Every save bumps `companies.version` (D-128), even one
   *   that changes nothing and so writes no COMPANY_UPDATED row; a save from before D-128 left only that audit row
   *   (read by entity and id, the `[companyId, entity, entityId]` index, as a never-saved company asks on every visit).
   * - `projects` and `items` count every row (archived and inactive ones were still set up); `users` counts active
   *   users, the founder included, so the step is done at more than one. Each counts only as far as its step reads
   *   (`take`: 1, 2 and 1), like `storekeeperMovements` below.
   * - `firstReceipt`: a RECEIPT that is not voided (a voided one was a mistake, not a first receipt).
   * - `storekeeperMovements`: `activationMovementWhere` unwindowed (ruling M18-b, owner answers O2 and Q3: the company's
   *   storekeepers together), counted only up to `ACTIVATION.movements`, which is all the step shows; the dashboard is
   *   read on every visit, and a larger count would be work for nothing.
   */
  private async setup(companyId: string, companyCreatedAt: Date, version: number): Promise<DashboardSetup> {
    const db = this.prisma.db;
    const [saved, projects, users, items, receipt, storekeeperMovements] = await Promise.all([
      version > 0 ? Promise.resolve(true) : db.auditLog.findFirst({ where: { entity: 'Company', entityId: companyId, action: 'COMPANY_UPDATED' }, select: { id: true } }).then((r) => r !== null),
      db.project.count({ take: 1 }),
      db.user.count({ where: { active: true }, take: 2 }),
      db.item.count({ take: 1 }),
      db.movement.findFirst({ where: { type: MovementType.RECEIPT, voided: false }, select: { id: true } }),
      db.movement.count({ where: activationMovementWhere(companyCreatedAt, { windowed: false }), take: ACTIVATION.movements }),
    ]);
    return { companySaved: saved, projects, users, items, firstReceipt: receipt !== null, storekeeperMovements };
  }
}
