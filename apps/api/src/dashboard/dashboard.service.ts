import { Injectable } from '@nestjs/common';
import { DASHBOARD_MOVER_DAYS, ProjectStatus, addDays, dayInZone, dec, zonedDayBounds, type Decimal, type DashboardMover, type DashboardResponse } from '@raseed/shared';
import { AlertsService } from '../alerts/alerts.service';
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

  async get(): Promise<DashboardResponse> {
    const db = this.prisma.db;
    const { timezone } = await db.company.findFirstOrThrow({ select: { timezone: true } });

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

    // Movers: the last DASHBOARD_MOVER_DAYS company days, today included.
    const today = dayInZone(new Date(), timezone);
    const { start } = zonedDayBounds(addDays(today, -(DASHBOARD_MOVER_DAYS - 1)), timezone);
    const { end } = zonedDayBounds(today, timezone);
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
    };
  }
}
