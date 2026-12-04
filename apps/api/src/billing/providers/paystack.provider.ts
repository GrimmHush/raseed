import { providerUnavailable, type InitiateResult, type ParsedWebhook, type PaymentProvider } from './payment-provider';

/**
 * SEAM for Task 5c (D-052, Ruling M6-f). Selected by `PAYMENT_PROVIDER=paystack`, but not yet
 * implemented: every call answers PAYMENT_PROVIDER_UNAVAILABLE, so a deploy that sets it early
 * fails closed (nothing is marked paid). Task 5c replaces this file with the real adapter:
 * `POST /transaction/initialize` for CARD, `POST /charge` (mobile_money mpesa) for MPESA, and
 * `charge.success` webhooks verified by HMAC-SHA512 (`x-paystack-signature`).
 */
export class PaystackPaymentProvider implements PaymentProvider {
  readonly id = 'paystack' as const;
  readonly requiresEmail = true;

  constructor(private readonly _secretKey: string) {}

  async initiate(): Promise<InitiateResult> {
    throw providerUnavailable();
  }

  parseWebhook(): ParsedWebhook | null {
    throw providerUnavailable();
  }
}
