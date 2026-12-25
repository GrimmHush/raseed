import type { BillingIntervalValue, PlanIdValue } from '@raseed/shared';
import type { PaddleProductIds } from '../config/paddle-env';
import type { PaddleCheckoutItem } from './providers/paddle.client';
import type { PaddleItem } from './providers/paddle-events';
import { seatMultiplier } from './pricing';

const PLAN_KEYS = ['BASIC', 'PROFESSIONAL', 'ENTERPRISE'] as const satisfies readonly PlanIdValue[];

/** What a company buys, or has bought, through Paddle. */
export interface PaddlePurchase {
  planId: PlanIdValue;
  interval: BillingIntervalValue;
  /** Over all ACTIVE projects: Paddle does not know which project a seat is for. */
  extraSeats: number;
  extraProjects: number;
}

/** The USD columns of a `plan_prices` row, in whole dollars. */
export interface UsdPrices {
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  extraSeatPriceUsd: number;
  extraProjectPriceUsd: number;
}

function cycleOf(interval: BillingIntervalValue): 'month' | 'year' {
  return interval === 'ANNUAL' ? 'year' : 'month';
}

/** The checkout lines of a purchase, priced from our own price list. An add-on's yearly price is 12 months of it. */
export function checkoutItems(purchase: PaddlePurchase, prices: UsdPrices, products: PaddleProductIds): PaddleCheckoutItem[] {
  const annual = purchase.interval === 'ANNUAL';
  const months = seatMultiplier(purchase.interval);
  const line = (productId: string, quantity: number, usd: number, name: string): PaddleCheckoutItem => ({
    productId,
    quantity,
    unitMinor: usd * 100,
    interval: cycleOf(purchase.interval),
    description: `${name} ${purchase.interval}`,
  });
  return [
    line(products[purchase.planId], 1, annual ? prices.annualPriceUsd : prices.monthlyPriceUsd, purchase.planId),
    line(products.EXTRA_SEAT, purchase.extraSeats, prices.extraSeatPriceUsd * months, 'EXTRA_SEAT'),
    line(products.EXTRA_PROJECT, purchase.extraProjects, prices.extraProjectPriceUsd * months, 'EXTRA_PROJECT'),
  ].filter((item) => item.quantity > 0);
}

/**
 * What a paid transaction bought, read from its own items; null when it is not exactly one of our plans plus our add-ons,
 * all on one interval. Access follows this, never what the checkout asked for.
 */
export function purchaseOf(items: readonly PaddleItem[], products: PaddleProductIds): PaddlePurchase | null {
  const plans = PLAN_KEYS.flatMap((planId) => items.filter((i) => i.productId === products[planId]).map((i) => ({ planId, item: i })));
  const seats = items.filter((i) => i.productId === products.EXTRA_SEAT);
  const projects = items.filter((i) => i.productId === products.EXTRA_PROJECT);
  const [plan] = plans;
  if (plans.length !== 1 || !plan || plan.item.quantity !== 1) return null;
  if (plans.length + seats.length + projects.length !== items.length) return null;
  if (items.some((i) => i.quantity < 1 || i.interval !== plan.item.interval)) return null;
  const interval = plan.item.interval === 'month' ? 'MONTHLY' : plan.item.interval === 'year' ? 'ANNUAL' : null;
  if (!interval) return null;
  const total = (list: readonly PaddleItem[]) => list.reduce((sum, i) => sum + i.quantity, 0);
  return { planId: plan.planId, interval, extraSeats: total(seats), extraProjects: total(projects) };
}

/** What the items cost per period, in cents, before tax. */
export function purchaseTotal(items: readonly PaddleCheckoutItem[]): number {
  return items.reduce((sum, i) => sum + i.unitMinor * i.quantity, 0);
}

/**
 * What a change costs today, in cents before tax, counted by us and not by Paddle (D-227). On the same interval: the
 * difference for the rest of the paid period. To another interval, whose period starts now: its full price less what is
 * left of the period paid for.
 */
export function changeCharge(from: readonly PaddleCheckoutItem[], to: readonly PaddleCheckoutItem[], period: { startsAt: Date; endsAt: Date }, now: Date): number {
  const length = period.endsAt.getTime() - period.startsAt.getTime();
  const left = length > 0 ? Math.min(1, Math.max(0, (period.endsAt.getTime() - now.getTime()) / length)) : 0;
  const restOf = (cents: number) => Math.round(cents * left);
  return from[0]?.interval === to[0]?.interval ? restOf(purchaseTotal(to) - purchaseTotal(from)) : purchaseTotal(to) - restOf(purchaseTotal(from));
}

/** Whether a subscription holds exactly this purchase. By product, quantity and interval: a price id differs per change. */
export function holds(items: readonly PaddleItem[], purchase: PaddlePurchase, products: PaddleProductIds): boolean {
  if (items.some((i) => i.interval !== cycleOf(purchase.interval))) return false;
  const wanted: Record<string, number> = { [products[purchase.planId]]: 1, [products.EXTRA_SEAT]: purchase.extraSeats, [products.EXTRA_PROJECT]: purchase.extraProjects };
  const held: Record<string, number> = {};
  for (const i of items) held[i.productId] = (held[i.productId] ?? 0) + i.quantity;
  return [...Object.keys(wanted), ...Object.keys(held)].every((id) => (wanted[id] ?? 0) === (held[id] ?? 0));
}

/** The paid period's end with the trial days unused when it was paid added to it; `endsAt` itself when none were left. */
export function withTrialDays(endsAt: Date, trialEndsAt: Date | null, paidAt: Date): Date {
  const left = trialEndsAt ? trialEndsAt.getTime() - paidAt.getTime() : 0;
  return left > 0 ? new Date(endsAt.getTime() + left) : endsAt;
}
