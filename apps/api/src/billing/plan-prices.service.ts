import { HttpStatus, Injectable } from '@nestjs/common';
import type { PlanPrice } from '@prisma/client';
import { ERROR_CODES, type BillingIntervalValue, type PlanIdValue } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { companyEffectiveFrom, resolvePrice, sortPriceRows, type PlanPrices, type PlanPriceRow } from './pricing';

/** The prices one charge is quoted at: a `plan_prices` row, and when it reached the company. */
export type QuotedPrices = PlanPrices & {
  priceId: string;
  effectiveFrom: Date;
  /** When this row started to apply to the company (`companyEffectiveFrom`); `effectiveFrom` on the public list. */
  effectiveForCompanyFrom: Date;
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  extraSeatPriceUsd: number;
  extraProjectPriceUsd: number;
};

/** A `plan_prices` row as the prices a charge is quoted at. */
export function quoted(row: PlanPriceRow, effectiveForCompanyFrom: Date): QuotedPrices {
  return {
    priceId: row.id,
    effectiveFrom: row.effectiveFrom,
    effectiveForCompanyFrom,
    monthlyPriceKes: row.monthlyPriceKes,
    annualPriceKes: row.annualPriceKes,
    extraSeatPriceKes: row.extraSeatPriceKes,
    extraProjectPriceKes: row.extraProjectPriceKes,
    monthlyPriceUsd: row.monthlyPriceUsd,
    annualPriceUsd: row.annualPriceUsd,
    extraSeatPriceUsd: row.extraSeatPriceUsd,
    extraProjectPriceUsd: row.extraProjectPriceUsd,
  };
}

function noPrice(planId: string, at: Date): DomainException {
  return new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'no price in effect', planId, at: at.toISOString() });
}

/**
 * M15 (O3, O5, A4, D-117): the one reader of `plan_prices`. Every price a quote, a payment check, the billing plan
 * list or the public price list uses comes from here; the price columns on `plans` are stale (P-e).
 */
@Injectable()
export class PlanPricesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The prices of `planId` for a charge dated `at`, for the company in the current tenant context (required: the
   * 30-day notice rule reads the company's creation date and its PRICE_CHANGE notices). Which date prices a charge
   * is the caller's (O5): a new period's start, or the current period's start for a proration. `interval` names the
   * charge for the caller's reading; one row carries both intervals' prices.
   */
  async priceAt(planId: PlanIdValue | string, _interval: BillingIntervalValue, at: Date): Promise<QuotedPrices> {
    const all = await this.companyPricesAt(at, [planId]);
    const prices = all.get(planId);
    if (!prices) throw DomainException.notFound('plan');
    return prices;
  }

  /** `priceAt` for every plan (or the plans named), in one read: the billing plan list (`GET /billing/plans`). */
  async companyPricesAt(at: Date, planIds?: readonly string[]): Promise<Map<string, QuotedPrices>> {
    const { db } = currentTenant();
    const rows = await db.planPrice.findMany({ where: planIds ? { planId: { in: [...planIds] } } : {} });
    const company = await db.company.findFirst({ select: { createdAt: true } });
    if (!company) throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'no company in context' });
    const notices = await db.billingNotice.findMany({
      where: { kind: 'PRICE_CHANGE', sentAt: { not: null }, planPriceId: { in: rows.map((r) => r.id) } },
      select: { planPriceId: true, sentAt: true },
    });
    const sent = new Map<string, Date>();
    for (const n of notices) if (n.planPriceId && n.sentAt) sent.set(n.planPriceId, n.sentAt);

    const out = new Map<string, QuotedPrices>();
    for (const [planId, planRows] of groupByPlan(rows)) {
      let row: PlanPriceRow;
      try {
        row = resolvePrice(planRows, at, company, sent);
      } catch {
        throw noPrice(planId, at);
      }
      const sorted = sortPriceRows(planRows);
      const predecessor = sorted[sorted.findIndex((r) => r.id === row.id) - 1] ?? null;
      // Non-null: resolvePrice returned this row because it applies at `at`.
      const from = companyEffectiveFrom(row, predecessor, company, sent.get(row.id) ?? null)!;
      out.set(planId, quoted(row, from));
    }
    return out;
  }

  /**
   * The public price list at `at` (`GET /public/plans`): per plan, the latest row with `effectiveFrom <= at`. No
   * company, so no notice rule: a prospective customer signs up on the list as it is.
   */
  async publicPricesAt(at: Date): Promise<Map<PlanIdValue, QuotedPrices>> {
    // plan_prices has no RLS and holds no tenant data: the unscoped client is correct before login.
    const rows = await this.prisma.raw.planPrice.findMany({ where: { effectiveFrom: { lte: at } }, orderBy: [{ effectiveFrom: 'desc' }] });
    const out = new Map<PlanIdValue, QuotedPrices>();
    for (const row of rows) {
      // The column is a plain string; the seed holds only the three tiers.
      const id = row.planId as PlanIdValue;
      if (!out.has(id)) out.set(id, quoted(row, row.effectiveFrom));
    }
    return out;
  }
}

function groupByPlan(rows: PlanPrice[]): Map<string, PlanPriceRow[]> {
  const out = new Map<string, PlanPriceRow[]>();
  for (const row of rows) {
    const list = out.get(row.planId) ?? [];
    list.push(row);
    out.set(row.planId, list);
  }
  return out;
}
