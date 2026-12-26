import { z } from 'zod';

/*
 * M31 (D-201): Paddle's webhook bodies as the app reads them. Shapes taken from real sandbox events of 2026-12-22
 * (`__fixtures__/paddle-*.json`), not from the docs alone. Amounts are strings in the currency's smallest unit.
 */

/** The `provider` value of every Paddle row and event. */
export const PADDLE = 'paddle';

/** One thing on a subscription, by product: a plan or an add-on. Never by price id, which differs per checkout (D-201). */
export interface PaddleItem {
  productId: string;
  quantity: number;
  /** How often it recurs (`month`, `year`), or null for a one-time charge. */
  interval: string | null;
}

/** Paddle's word for the brand (`visa`, `american_express`, ...) and the last four digits. */
export interface PaddleCard {
  type: string;
  last4: string;
}

interface PaddleEventBase {
  eventId: string;
  occurredAt: Date;
}

/** Money taken: `transaction.completed`, for a first payment, a renewal or a change. */
export interface PaddlePaymentEvent extends PaddleEventBase {
  kind: 'PAYMENT';
  transactionId: string;
  /** Null for a one-time charge that is not on a subscription. */
  subscriptionId: string | null;
  /** The reference our server put on the first transaction; Paddle copies it to the subscription and its renewals. */
  reference: string | null;
  invoiceNumber: string | null;
  items: PaddleItem[];
  /** `api` (our checkout), `subscription_recurring` (a renewal), `subscription_update`, `subscription_charge`, ... */
  origin: string;
  /** Our change this payment is the minimum charge of (D-204), or null. */
  changeId: string | null;
  currency: string;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
  /** What this payment paid for. The ONLY source of a company's paid period: see `PaddleSubscriptionEvent`. */
  period: { startsAt: Date; endsAt: Date } | null;
  paidAt: Date;
  /** The card it was taken from, or null for another way of paying. All of the card we keep (D-221). */
  card: PaddleCard | null;
}

/**
 * The subscription's state. It carries NO period on purpose: Paddle moves `current_billing_period` to the new period
 * before it has charged for it, and leaves it there when the card is declined, so reading it would give an unpaid
 * month (seen in the sandbox, D-201).
 */
export interface PaddleSubscriptionEvent extends PaddleEventBase {
  kind: 'SUBSCRIPTION';
  subscriptionId: string;
  customerId: string;
  reference: string | null;
  status: 'active' | 'canceled' | 'past_due' | 'paused' | 'trialing';
  items: PaddleItem[];
  nextBilledAt: Date | null;
  /** When a cancellation at the period's end takes effect, or null when none is scheduled. */
  cancelsAt: Date | null;
  canceledAt: Date | null;
}

/** A refund, credit or chargeback, and each change of its status. */
export interface PaddleAdjustmentEvent extends PaddleEventBase {
  kind: 'ADJUSTMENT';
  adjustmentId: string;
  transactionId: string;
  subscriptionId: string | null;
  action: string;
  status: string;
  currency: string;
  taxMinor: number;
  totalMinor: number;
}

export type PaddleEvent = PaddlePaymentEvent | PaddleSubscriptionEvent | PaddleAdjustmentEvent;

/** `payment_events.eventId`, and every Paddle id, fits VARCHAR(100). */
const id = z.string().min(1).max(100);
const when = z.string().datetime({ offset: true }).transform((s) => new Date(s));
/** A whole amount in the smallest unit; refused past 2^53, where a number would no longer be exact. */
const minor = z
  .string()
  .regex(/^-?\d{1,16}$/)
  .transform(Number)
  .refine(Number.isSafeInteger, 'Expected an exact amount');
/** `custom_data` is ours but passes through Paddle: anything without our reference reads as none. */
const reference = z
  .object({ raseed_reference: id })
  .transform((d) => d.raseed_reference)
  .nullish()
  .catch(null)
  .transform((v) => v ?? null);

/** The change id our minimum charge carries on its price; anything else reads as none. */
export const changeTag = z
  .object({ raseed_change: id })
  .transform((d) => d.raseed_change)
  .nullish()
  .catch(null)
  .transform((v) => v ?? null);

/** Shown to the customer and nothing else, so a shape we do not know reads as none and never stops a payment. */
const card = z
  .object({ type: z.string().min(1).max(20), last4: z.string().regex(/^[0-9]{4}$/) })
  .nullish()
  .catch(null)
  .transform((v) => v ?? null);
const methodDetails = z
  .object({ card })
  .transform((d) => d.card)
  .nullish()
  .catch(null)
  .transform((v) => v ?? null);
/** A new card is `authorized`, for nothing; a payment is `captured`. A failed attempt beside them is `error`. */
const TAKEN = new Set(['captured', 'authorized']);

const paymentData = z.object({
  id,
  status: z.literal('completed'),
  subscription_id: id.nullable(),
  custom_data: reference,
  invoice_number: id.nullable(),
  origin: id,
  currency_code: z.string().length(3),
  billing_period: z.object({ starts_at: when, ends_at: when }).nullable(),
  billed_at: when.nullable(),
  // A plan change credits the old plan as a line with a negative quantity.
  items: z.array(z.object({ quantity: z.number().int(), price: z.object({ product_id: id, custom_data: changeTag, billing_cycle: z.object({ interval: z.string(), frequency: z.literal(1) }).nullable() }) })),
  details: z.object({ totals: z.object({ tax: minor, total: minor }) }),
  payments: z.array(z.object({ status: z.string(), captured_at: when.nullish(), method_details: methodDetails })),
});

const subscriptionData = z.object({
  id,
  customer_id: id,
  custom_data: reference,
  status: z.enum(['active', 'canceled', 'past_due', 'paused', 'trialing']),
  items: z.array(z.object({ quantity: z.number().int().positive(), price: z.object({ product_id: id, billing_cycle: z.object({ interval: z.string() }).nullish() }) })),
  next_billed_at: when.nullable(),
  scheduled_change: z.object({ action: z.string(), effective_at: when }).nullable(),
  canceled_at: when.nullable(),
});

const adjustmentData = z.object({
  id,
  transaction_id: id,
  subscription_id: id.nullable(),
  action: id,
  status: id,
  currency_code: z.string().length(3),
  totals: z.object({ tax: minor, total: minor }),
});

const envelope = z.object({ event_id: id, event_type: z.string(), occurred_at: when, data: z.unknown() });

/** A handled event type whose body the app could not read: the caller must alert, because it may be money. */
export class PaddleEventUnreadableError extends Error {
  constructor(
    readonly eventId: string,
    readonly eventType: string,
    paths: string[],
  ) {
    super(`paddle ${eventType} ${eventId} unreadable at: ${paths.join(', ')}`);
  }
}

function read<T>(schema: z.ZodType<T>, event: { event_id: string; event_type: string; data?: unknown }): T {
  const parsed = schema.safeParse(event.data);
  // Field paths only: the values are a customer's.
  if (!parsed.success) throw new PaddleEventUnreadableError(event.event_id, event.event_type, parsed.error.issues.map((i) => i.path.join('.')));
  return parsed.data;
}

/**
 * One verified webhook body as an event, or null for a type the app does not use (`transaction.paid` among them: it can
 * arrive without the subscription and invoice number `transaction.completed` carries). Throws
 * `PaddleEventUnreadableError` for a type it does use but cannot read.
 */
export function parsePaddleEvent(json: unknown): PaddleEvent | null {
  const parsed = envelope.safeParse(json);
  if (!parsed.success) return null;
  const event = parsed.data;
  const base = { eventId: event.event_id, occurredAt: event.occurred_at };

  if (event.event_type === 'transaction.completed') {
    const d = read(paymentData, event);
    const captured = d.payments.find((p) => p.status === 'captured')?.captured_at;
    return {
      ...base,
      kind: 'PAYMENT',
      transactionId: d.id,
      subscriptionId: d.subscription_id,
      reference: d.custom_data,
      invoiceNumber: d.invoice_number,
      items: d.items.map((i) => ({ productId: i.price.product_id, quantity: i.quantity, interval: i.price.billing_cycle?.interval ?? null })),
      origin: d.origin,
      changeId: d.items.find((i) => i.price.custom_data)?.price.custom_data ?? null,
      currency: d.currency_code,
      netMinor: d.details.totals.total - d.details.totals.tax,
      taxMinor: d.details.totals.tax,
      totalMinor: d.details.totals.total,
      period: d.billing_period && { startsAt: d.billing_period.starts_at, endsAt: d.billing_period.ends_at },
      paidAt: captured ?? d.billed_at ?? event.occurred_at,
      card: d.payments.find((p) => TAKEN.has(p.status))?.method_details ?? null,
    };
  }
  if (event.event_type.startsWith('subscription.')) {
    const d = read(subscriptionData, event);
    return {
      ...base,
      kind: 'SUBSCRIPTION',
      subscriptionId: d.id,
      customerId: d.customer_id,
      reference: d.custom_data,
      status: d.status,
      items: d.items.map((i) => ({ productId: i.price.product_id, quantity: i.quantity, interval: i.price.billing_cycle?.interval ?? null })),
      nextBilledAt: d.next_billed_at,
      cancelsAt: d.scheduled_change?.action === 'cancel' ? d.scheduled_change.effective_at : null,
      canceledAt: d.canceled_at,
    };
  }
  if (event.event_type.startsWith('adjustment.')) {
    const d = read(adjustmentData, event);
    return {
      ...base,
      kind: 'ADJUSTMENT',
      adjustmentId: d.id,
      transactionId: d.transaction_id,
      subscriptionId: d.subscription_id,
      action: d.action,
      status: d.status,
      currency: d.currency_code,
      taxMinor: d.totals.tax,
      totalMinor: d.totals.total,
    };
  }
  return null;
}
