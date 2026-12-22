import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { getEnv } from '../../config/env';
import type { PaddleProductIds } from '../../config/paddle-env';
import { paymentRequestDeclined, providerUnavailable } from './payment-provider';

const BASE_URLS = { sandbox: 'https://sandbox-api.paddle.com', live: 'https://api.paddle.com' } as const;
const TIMEOUT_MS = 10_000;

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
const subscription = z.object({
  data: z.object({ status: z.string(), next_billed_at: z.string().datetime({ offset: true }).nullable() }),
});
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
      items: items.map((item) => ({
        quantity: item.quantity,
        price: {
          product_id: item.productId,
          description: item.description,
          tax_mode: 'external',
          unit_price: { amount: String(item.unitMinor), currency_code: 'USD' },
          billing_cycle: { interval: item.interval, frequency: 1 },
          quantity: { minimum: item.quantity, maximum: item.quantity },
        },
      })),
    };
    return (await this.request('POST', '/transactions', created, reference, body)).data.id;
  }

  async getSubscription(id: string): Promise<{ status: string; nextBilledAt: Date | null }> {
    const { data } = await this.request('GET', `/subscriptions/${encodeURIComponent(id)}`, subscription, id);
    return { status: data.status, nextBilledAt: data.next_billed_at ? new Date(data.next_billed_at) : null };
  }

  /** Moves the next charge without charging now: how unused trial days are kept. */
  async moveNextBilling(id: string, at: Date): Promise<void> {
    await this.request('PATCH', `/subscriptions/${encodeURIComponent(id)}`, subscription, id, {
      next_billed_at: at.toISOString(),
      proration_billing_mode: 'do_not_bill',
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
      throw paymentRequestDeclined();
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw unavailable('unreadable body');
    return parsed.data;
  }
}
