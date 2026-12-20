import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';

/**
 * A whole number from a provider's JSON, of any size. zod 4's `.int()` refuses anything past 2^53, and a Paystack
 * transaction id is unsigned 64-bit (D-052): a refused `charge.success` is a paid invoice never marked paid. This is
 * zod 3's `.int()`, which was `Number.isInteger`.
 */
export const wholeNumber = () => z.number().refine(Number.isInteger, 'Expected an integer');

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

/**
 * M15 (C21, P-d, D-123): what the provider says about one reference. SUCCESS is information only: payment is taken from
 * the signed webhook alone (D-052). FAILED: the payment ended unpaid (`reason` is the provider's text, if any).
 * ABANDONED: the provider calls it abandoned, which for an M-Pesa push may still be live on the phone; the caller
 * counts it as failed only past the approval window (fix round 1). PENDING: anything else, including a reference the
 * provider does not know yet.
 */
export interface VerifyResult {
  status: 'SUCCESS' | 'FAILED' | 'ABANDONED' | 'PENDING';
  reason: string | null;
}

/** M15 (C14, D-123): one provider transaction in a time window, for the reconciliation (Task 8). */
export interface ProviderTransaction {
  reference: string;
  /** REVERSED: Paystack `reversed`, a refunded payment (M15 Task 8 fix round 1). */
  status: 'SUCCESS' | 'FAILED' | 'PENDING' | 'REVERSED';
  /** In whole shillings when the currency is KES; the provider's amount divided by 100 (it may carry cents). */
  amountKes: number;
  currency: string;
  paidAt: Date | null;
  reason: string | null;
}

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
  /**
   * M15 (C21, P-d): asks the provider how a reference stands. Throws `PAYMENT_PROVIDER_UNAVAILABLE` (503) when it
   * cannot be asked; the caller treats that as PENDING. Never records anything.
   */
  verifyTransaction(reference: string): Promise<VerifyResult>;
  /** M15 (C14): every transaction created in `[from, to]`, all pages. Throws `PAYMENT_PROVIDER_UNAVAILABLE` (503). */
  listTransactions(from: Date, to: Date): Promise<ProviderTransaction[]>;
}

/** The longest provider reason an outcome row keeps (`payment_attempt_outcomes.reason` is VARCHAR(60)). */
export const OUTCOME_REASON_MAX = 60;

/** A provider's free-text reason, trimmed and cut to the column; null when empty. */
export function outcomeReason(text: string | null | undefined): string | null {
  const trimmed = (text ?? '').replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, OUTCOME_REASON_MAX) : null;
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
