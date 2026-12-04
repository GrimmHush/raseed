import { Injectable } from '@nestjs/common';
import { getEnv } from '../../config/env';
import { FakePaymentProvider } from './fake.provider';
import type { PaymentProvider } from './payment-provider';
import { PaystackPaymentProvider } from './paystack.provider';

/**
 * D-052: the one configured payment provider, chosen by `PAYMENT_PROVIDER` when the app is built
 * (`fake` | `paystack` | unset). config/env.ts has already required the provider's secret and refused
 * `fake` in production.
 */
@Injectable()
export class PaymentProviderRegistry {
  private readonly provider: PaymentProvider | null;

  constructor() {
    const env = getEnv();
    switch (env.PAYMENT_PROVIDER) {
      case 'fake':
        this.provider = new FakePaymentProvider(env.FAKE_PAYMENT_SECRET as string, env.PUBLIC_WEB_URL);
        break;
      case 'paystack':
        this.provider = new PaystackPaymentProvider(env.PAYSTACK_SECRET_KEY as string);
        break;
      default:
        this.provider = null;
    }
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
