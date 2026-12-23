import { Injectable } from '@nestjs/common';
import { getEnv } from '../../config/env';
import { FakePaymentProvider } from './fake.provider';
import type { PaymentProvider } from './payment-provider';

/**
 * D-052: the provider behind the shilling (KES) invoices, chosen by `PAYMENT_PROVIDER` when the app is built. Only
 * `fake` is left (D-205): production has none, so a KES invoice there is settled by a manual payment. Paddle bills in
 * dollars through its own services (`PaddleClient`), not through this seam. config/env.ts has already required the
 * fake's secret and refused it in production.
 */
@Injectable()
export class PaymentProviderRegistry {
  private readonly provider: PaymentProvider | null;

  constructor() {
    const env = getEnv();
    this.provider = env.PAYMENT_PROVIDER === 'fake' ? new FakePaymentProvider(env.FAKE_PAYMENT_SECRET as string, env.PUBLIC_WEB_URL) : null;
  }

  /** The configured provider, or null (only manual payments work). */
  active(): PaymentProvider | null {
    return this.provider;
  }

  /** The configured provider if its id is `id`, else null (a webhook for another provider is 404). */
  byId(id: string): PaymentProvider | null {
    return this.provider?.id === id ? this.provider : null;
  }

  /** The fake provider when it is the configured one; `/billing/fake/complete` exists only then. */
  fake(): FakePaymentProvider | null {
    return this.provider instanceof FakePaymentProvider ? this.provider : null;
  }
}
