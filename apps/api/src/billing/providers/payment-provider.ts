import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';

/** The provider ids `PAYMENT_PROVIDER` selects (D-052). Also the `provider` column of attempts and payments. */
export type PaymentProviderId = 'fake' | 'paystack';

/** How a customer pays through a provider. */
export type ProviderPaymentMethod = 'MPESA' | 'CARD';

export interface InitiateRequest {
  invoiceId: string;
  /** The attempt's provider reference, `rsd_<invoice uuid without dashes>_<attempt n>`. */
  reference: string;
  amountKes: number;
  method: ProviderPaymentMethod;
  phone?: string;
  /** Null only for a provider whose `requiresEmail` is false. */
  email: string | null;
  /** Where the provider sends the customer back to after a redirect checkout. */
  callbackUrl: string;
}

export type InitiateResult = { kind: 'STK_SENT' } | { kind: 'REDIRECT'; url: string };

/** A verified webhook event, provider-neutral. */
export interface ParsedWebhook {
  eventId: string;
  reference: string;
  amountKes: number;
  currency: string;
  paid: boolean;
  method: ProviderPaymentMethod;
  paidAt: Date;
}

/**
 * D-052: the seam between billing and a payment provider. Adding a provider (IntaSend, Pesapal) is
 * one new file implementing this and one line in `provider.registry.ts`; the pay endpoint, webhook
 * route, idempotency (A1) and `BillingService.applyPayment` are unchanged.
 */
export interface PaymentProvider {
  readonly id: PaymentProviderId;
  /**
   * Whether `initiate` needs a payer email (Paystack does). Not in the plan's interface text: added
   * so the pay endpoint can refuse `BILLING_EMAIL_REQUIRED` without knowing provider names.
   */
  readonly requiresEmail: boolean;
  /**
   * Whether an MPESA `initiate` needs `phone` (Paystack's STK push does; the fake does not). Like
   * `requiresEmail`, added so the pay endpoint refuses a missing phone (422 VALIDATION_FAILED on `phone`)
   * before it records an attempt, without knowing provider names (Task 5c).
   */
  readonly requiresMpesaPhone: boolean;
  initiate(req: InitiateRequest): Promise<InitiateResult>;
  /**
   * Verifies the signature over the EXACT raw bytes (A9) and returns the event, or null for an
   * event the app ignores (another event type). Throws `WEBHOOK_SIGNATURE_INVALID` (401) when the
   * signature is missing or wrong; nothing is recorded then.
   */
  parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): ParsedWebhook | null;
}

export function webhookSignatureInvalid(): DomainException {
  return new DomainException(ERROR_CODES.WEBHOOK_SIGNATURE_INVALID, HttpStatus.UNAUTHORIZED);
}

export function providerUnavailable(): DomainException {
  return new DomainException(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE, HttpStatus.SERVICE_UNAVAILABLE);
}

/** The provider refused to start this payment (Task 5c). 422: nothing was charged. */
export function paymentRequestDeclined(): DomainException {
  return new DomainException(ERROR_CODES.PAYMENT_REQUEST_DECLINED, HttpStatus.UNPROCESSABLE_ENTITY);
}

/** 422 VALIDATION_FAILED on `phone`: an MPESA payment through a provider that needs the number. */
export function mpesaPhoneRequired(): DomainException {
  return new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, { fields: [{ path: 'phone', code: 'custom' }] });
}
