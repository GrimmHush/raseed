import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { getEnv } from '../../config/env';
import type { PaddleProductIds } from '../../config/paddle-env';
import { changeTag, type PaddleItem } from './paddle-events';
import { paymentRequestDeclined, providerUnavailable } from './payment-provider';

const BASE_URLS = { sandbox: 'https://sandbox-api.paddle.com', live: 'https://api.paddle.com' } as const;
const TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;

/** One line of a checkout: an inline price on one of our Paddle products, its quantity fixed so the buyer cannot change it (D-201). */
export interface PaddleCheckoutItem {
  productId: string;
  quantity: number;
  /** What one unit costs per interval, in cents, before tax. */
  unitMinor: number;
  interval: 'month' | 'year';
  description: string;
}

const created = z.object({ data: z.object({ id: z.string().min(1).max(100) }) });
const when = z.string().datetime({ offset: true }).transform((s) => new Date(s));
const minor = z.string().regex(/^-?\d{1,15}$/).transform(Number);
const totals = z.object({ details: z.object({ totals: z.object({ subtotal: minor, tax: minor, total: minor }) }) });
const subscriptionData = z.object({
  id: z.string(),
  status: z.string(),
  next_billed_at: when.nullable(),
  scheduled_change: z.object({ action: z.string() }).nullable(),
  items: z.array(
    z.object({
      quantity: z.number().int(),
      previously_billed_at: z.string().nullish(),
      price: z.object({ product_id: z.string(), billing_cycle: z.object({ interval: z.string() }).nullable() }),
    }),
  ),
});
const subscription = z.object({ data: subscriptionData });
const preview = z.object({
  data: z.object({ currency_code: z.string(), next_billed_at: when.nullable(), immediate_transaction: totals.nullable(), next_transaction: totals.nullable() }),
});
const cardChange = z.object({ data: z.object({ id: z.string().min(1).max(100) }) });
const link = z.object({ data: z.object({ url: z.string().url().startsWith('https://') }) });
const meta = z.object({ pagination: z.object({ has_more: z.boolean() }) });
const transactionList = z.object({
  data: z.array(z.object({ id: z.string(), subscription_id: z.string().nullable(), custom_data: z.object({ raseed_reference: z.string().optional() }).nullable().catch(null), updated_at: when })),
  meta,
});
const changeCharges = z.object({ data: z.array(z.object({ id: z.string(), items: z.array(z.object({ price: z.object({ custom_data: changeTag }) })) })), meta });
const subscriptionList = z.object({ data: z.array(subscriptionData), meta });

/** The change costs something, but less than Paddle can take from a card. Nothing was charged or changed. */
export class BelowMinimumChargeError extends Error {}

/** A completed payment, as the daily check reads it. `reference` is the one our server put on the checkout. */
export interface PaddlePaidTransaction {
  id: string;
  subscriptionId: string | null;
  reference: string | null;
  updatedAt: Date;
}

/** A subscription as Paddle holds it now. */
export interface PaddleSubscriptionState {
  id: string;
  status: string;
  nextBilledAt: Date | null;
  cancelScheduled: boolean;
  items: PaddleItem[];
  /** False when an item was set without billing it: Paddle then credits nothing for the time already paid (D-227). */
  credits: boolean;
}

function state(data: z.infer<typeof subscriptionData>): PaddleSubscriptionState {
  return {
    id: data.id,
    status: data.status,
    nextBilledAt: data.next_billed_at,
    cancelScheduled: data.scheduled_change?.action === 'cancel',
    items: data.items.map((i) => ({ productId: i.price.product_id, quantity: i.quantity, interval: i.price.billing_cycle?.interval ?? null })),
    credits: data.items.every((i) => i.previously_billed_at !== null),
  };
}

function wireItems(items: readonly PaddleCheckoutItem[]) {
  return items.map((item) => ({
    quantity: item.quantity,
    price: {
      product_id: item.productId,
      description: item.description,
      tax_mode: 'external',
      unit_price: { amount: String(item.unitMinor), currency_code: 'USD' },
      billing_cycle: { interval: item.interval, frequency: 1 },
      quantity: { minimum: item.quantity, maximum: item.quantity },
    },
  }));
}

/** One payment beside the subscription, before tax. `changeId` comes back on it and its event. */
export interface PaddleOneOffCharge {
  productId: string;
  changeId: string;
  amountMinor: number;
}

function oneOffCharge({ productId, changeId, amountMinor }: PaddleOneOffCharge) {
  return {
    effective_from: 'immediately',
    on_payment_failure: 'prevent_change',
    items: [
      {
        quantity: 1,
        price: {
          product_id: productId,
          description: 'CHANGE_CHARGE',
          name: 'Change to your subscription',
          tax_mode: 'external',
          custom_data: { raseed_change: changeId },
          unit_price: { amount: String(amountMinor), currency_code: 'USD' },
          quantity: { minimum: 1, maximum: 1 },
        },
      },
    ],
  };
}

const subscriptionPath = (id: string) => `/subscriptions/${encodeURIComponent(id)}`;
/** A failed charge leaves the subscription as it was. */
const CHARGE_NOW = { proration_billing_mode: 'prorated_immediately', on_payment_failure: 'prevent_change' };
const NO_CHARGE = { proration_billing_mode: 'do_not_bill' };
/** Paddle's smallest card payment is 70 US cents, tax included; before tax this is never under it (D-204). */
export const MINIMUM_CHARGE_MINOR = 70;
const BELOW_MINIMUM_CODE = 'subscription_update_transaction_balance_less_than_charge_limit';
const refusal = z.object({ error: z.object({ code: z.string().max(100) }) });

/**
 * M31 (D-201): the calls Raseed makes to Paddle's API. Each may take up to TIMEOUT_MS, so none is made inside a database
 * transaction. Errors: 422 PAYMENT_REQUEST_DECLINED when Paddle refuses the request, 503 PAYMENT_PROVIDER_UNAVAILABLE for
 * everything else. Only the path, our reference and Paddle's error code are logged.
 */
@Injectable()
export class PaddleClient {
  private readonly logger = new Logger(PaddleClient.name);

  /** Whether Paddle is the configured provider; `config/env.ts` has then required every Paddle setting. */
  enabled(): boolean {
    return getEnv().PAYMENT_PROVIDER === 'paddle';
  }

  productIds(): PaddleProductIds {
    return getEnv().PADDLE_PRODUCT_IDS as PaddleProductIds;
  }

  webhookSecret(): string {
    return getEnv().PADDLE_WEBHOOK_SECRET as string;
  }

  /** Creates the transaction a checkout page opens; its id. `reference` comes back on every event about it. */
  async createTransaction(items: readonly PaddleCheckoutItem[], reference: string): Promise<string> {
    const body = {
      collection_mode: 'automatic',
      currency_code: 'USD',
      custom_data: { raseed_reference: reference },
      items: wireItems(items),
    };
    return (await this.request('POST', '/transactions', created, reference, body)).data.id;
  }

  async getSubscription(id: string): Promise<PaddleSubscriptionState> {
    return state((await this.request('GET', subscriptionPath(id), subscription, id)).data);
  }

  /** What `setItems` would do. Changes nothing. */
  async previewItems(id: string, items: readonly PaddleCheckoutItem[], charge: boolean): Promise<z.infer<typeof preview>['data']> {
    return (await this.request('PATCH', `${subscriptionPath(id)}/preview`, preview, id, { items: wireItems(items), ...(charge ? CHARGE_NOW : NO_CHARGE) })).data;
  }

  /** What `chargeOnce` would take. Changes nothing. */
  async previewCharge(id: string, charge: Omit<PaddleOneOffCharge, 'changeId'>): Promise<z.infer<typeof preview>['data']> {
    return (await this.request('POST', `${subscriptionPath(id)}/charge/preview`, preview, id, oneOffCharge({ ...charge, changeId: 'preview' }))).data;
  }

  /** Takes this amount now, or nothing. The subscription's items and dates stay as they are. */
  async chargeOnce(id: string, charge: PaddleOneOffCharge): Promise<void> {
    await this.request('POST', `${subscriptionPath(id)}/charge`, subscription, id, oneOffCharge(charge));
  }

  /** Whether the one-off charge made for this change was paid. */
  async chargePaid(id: string, changeId: string): Promise<boolean> {
    const query = { subscription_id: id, origin: 'subscription_charge', status: 'paid,completed' };
    const charges = await this.pages('/transactions', query, changeCharges, id);
    return charges.some((t) => t.items.some((i) => i.price.custom_data === changeId));
  }

  /** Replaces the items. `charge`: the card pays the difference now, or nothing changes; `BelowMinimumChargeError` when that is too little to charge. Otherwise only later payments differ. Items on another interval start a period now. Answers when the card is charged next. */
  async setItems(id: string, items: readonly PaddleCheckoutItem[], charge: boolean): Promise<Date | null> {
    return state((await this.request('PATCH', subscriptionPath(id), subscription, id, { items: wireItems(items), ...(charge ? CHARGE_NOW : NO_CHARGE) })).data).nextBilledAt;
  }

  async cancel(id: string, when: 'next_billing_period' | 'immediately'): Promise<void> {
    await this.request('POST', `${subscriptionPath(id)}/cancel`, subscription, id, { effective_from: when });
  }

  async undoCancel(id: string): Promise<PaddleSubscriptionState> {
    return state((await this.request('PATCH', subscriptionPath(id), subscription, id, { scheduled_change: null })).data);
  }

  /** The transaction whose checkout changes the card, or pays an overdue renewal with a new one. */
  async cardChangeTransaction(id: string): Promise<string> {
    return (await this.request('GET', `${subscriptionPath(id)}/update-payment-method-transaction`, cardChange, id)).data.id;
  }

  /** A short-lived link to Paddle's invoice PDF. */
  async invoiceUrl(transactionId: string): Promise<string> {
    return (await this.request('GET', `/transactions/${encodeURIComponent(transactionId)}/invoice`, link, transactionId)).data.url;
  }

  /** Every payment completed since `since`, for the daily check. */
  async completedSince(since: Date): Promise<PaddlePaidTransaction[]> {
    const rows = await this.pages('/transactions', { status: 'completed', 'updated_at[GTE]': since.toISOString() }, transactionList);
    return rows.map((t) => ({ id: t.id, subscriptionId: t.subscription_id, reference: t.custom_data?.raseed_reference ?? null, updatedAt: t.updated_at }));
  }

  /** Every subscription that can still charge a card, for the daily check. */
  async liveSubscriptions(): Promise<PaddleSubscriptionState[]> {
    return (await this.pages('/subscriptions', { status: 'active,past_due,paused,trialing' }, subscriptionList)).map(state);
  }

  private async pages<T extends { id: string }>(path: string, query: Record<string, string>, schema: z.ZodType<{ data: T[]; meta: z.infer<typeof meta> }>, reference = 'daily-check'): Promise<T[]> {
    const all: T[] = [];
    for (let after: string | undefined; ; ) {
      const params = new URLSearchParams({ ...query, per_page: String(PAGE_SIZE), ...(after ? { after } : {}) });
      const page = await this.request('GET', `${path}?${params}`, schema, reference);
      all.push(...page.data);
      after = page.data.at(-1)?.id;
      if (!page.meta.pagination.has_more || !after) return all;
    }
  }

  /** Moves the next charge without charging now: how unused trial days, or a paid year, are kept. */
  async moveNextBilling(id: string, at: Date): Promise<void> {
    await this.request('PATCH', subscriptionPath(id), subscription, id, {
      next_billed_at: at.toISOString(),
      ...NO_CHARGE,
    });
  }

  private async request<T>(method: 'GET' | 'POST' | 'PATCH', path: string, schema: z.ZodType<T>, reference: string, body?: object): Promise<T> {
    const env = getEnv();
    const unavailable = (reason: string) => {
      this.logger.warn(`paddle ${method} ${path} unavailable: ref=${reference} ${reason}`);
      return providerUnavailable();
    };
    let status: number;
    let json: unknown;
    try {
      const res = await fetch(`${BASE_URLS[env.PADDLE_ENV ?? 'sandbox']}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${env.PADDLE_API_KEY}`,
          Accept: 'application/json',
          'Paddle-Version': '1',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        // Covers reading the body too.
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      json = await res.json();
    } catch (error) {
      throw unavailable(error instanceof Error ? error.name : 'error');
    }
    if (status >= 500 || [401, 403, 429].includes(status)) throw unavailable(`http ${status}`);
    if (status >= 400) {
      const code = refusal.safeParse(json);
      this.logger.warn(`paddle ${method} ${path} declined: ref=${reference} http ${status} ${code.success ? code.data.error.code : ''}`);
      if (code.success && code.data.error.code === BELOW_MINIMUM_CODE) throw new BelowMinimumChargeError();
      throw paymentRequestDeclined();
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw unavailable('unreadable body');
    return parsed.data;
  }
}
