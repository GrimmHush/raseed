import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  webhookSignatureInvalid,
  type InitiateRequest,
  type InitiateResult,
  type ParsedWebhook,
  type PaymentProvider,
  type ProviderPaymentMethod,
  type ProviderTransaction,
  type VerifyResult,
  wholeNumber,
} from './payment-provider';

/** The fake provider's signature header: hex HMAC-SHA256 of the raw body with FAKE_PAYMENT_SECRET. */
export const FAKE_SIGNATURE_HEADER = 'x-fake-signature';

/** The fake webhook body (D-052). `POST /billing/fake/complete` builds exactly this. */
export const fakeWebhookSchema = z.object({
  id: z.string().min(1).max(100),
  reference: z.string().min(1).max(100),
  amountKes: wholeNumber().nonnegative(),
  currency: z.string().min(1).max(10),
  status: z.string().min(1).max(30),
  method: z.enum(['MPESA', 'CARD']),
  paidAt: z.string().datetime(),
});
export type FakeWebhookBody = z.infer<typeof fakeWebhookSchema>;

/**
 * D-052: `PAYMENT_PROVIDER=fake`, for development and tests; refused at boot in production
 * (config/env.ts). CARD redirects to the web route `/billing/fake-checkout?ref=…`, MPESA answers
 * STK_SENT; either is completed by `POST /billing/fake/complete`, which signs a webhook body with
 * the secret and feeds it through the real webhook path.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly id = 'fake' as const;
  readonly requiresEmail = false;
  readonly requiresMpesaPhone = false;
  /**
   * The method each reference was initiated with, so the completion reports it. payment_attempts
   * has no method column; this is process memory, so after a restart a completion reports CARD.
   * Only the fake needs it: a real provider's webhook carries the channel.
   */
  private readonly methods = new Map<string, ProviderPaymentMethod>();
  /** M15: what `verifyTransaction` answers per reference (PENDING when unset). Set by tests and by nothing else. */
  private readonly verifyAnswers = new Map<string, VerifyResult>();
  /**
   * M15 (D-124): every paid webhook this process parsed, by reference, as the fake's transaction list. Process memory,
   * like `methods`: after a restart the reconciliation reads earlier fake payments as RECORDED_NOT_PAID (dev only; the
   * fake is refused in production).
   */
  private readonly paid = new Map<string, ProviderTransaction>();
  /** M27: the unpaid transactions tests listed (`setListed`). Set by tests and by nothing else. */
  private readonly listed = new Map<string, ProviderTransaction>();

  constructor(
    private readonly secret: string,
    private readonly publicWebUrl: string,
  ) {}

  async initiate(req: InitiateRequest): Promise<InitiateResult> {
    this.methods.set(req.reference, req.method);
    if (req.method === 'MPESA') return { kind: 'STK_SENT' };
    return { kind: 'REDIRECT', url: `${this.publicWebUrl.replace(/\/+$/, '')}/billing/fake-checkout?ref=${encodeURIComponent(req.reference)}` };
  }

  /** M15 (C21): the fake has no real push; a reference is PENDING until a test says otherwise. */
  async verifyTransaction(reference: string): Promise<VerifyResult> {
    return this.verifyAnswers.get(reference) ?? { status: 'PENDING', reason: null };
  }

  /**
   * M15 (D-124): the paid webhooks this process parsed whose paid date is in `[from, to]`. M27 (D-198): plus the
   * unpaid transactions a test listed (`setListed`), which have no paid date and are always in the window.
   */
  async listTransactions(from: Date, to: Date): Promise<ProviderTransaction[]> {
    const paid = [...this.paid.values()].filter((tx) => tx.paidAt !== null && tx.paidAt >= from && tx.paidAt <= to);
    return [...paid, ...this.listed.values()];
  }

  /** M27 test hook: an unpaid transaction (FAILED, PENDING) the list shows from now on, by reference. */
  setListed(tx: ProviderTransaction): void {
    this.listed.set(tx.reference, tx);
  }

  /** M27 test hook: forget every transaction `setListed` added. */
  clearListed(): void {
    this.listed.clear();
  }

  /** Test hook: what `verifyTransaction` answers for `reference` from now on. */
  setVerifyAnswer(reference: string, answer: VerifyResult): void {
    this.verifyAnswers.set(reference, answer);
  }

  methodFor(reference: string): ProviderPaymentMethod {
    return this.methods.get(reference) ?? 'CARD';
  }

  sign(rawBody: Buffer): string {
    return createHmac('sha256', this.secret).update(rawBody).digest('hex');
  }

  parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): ParsedWebhook | null {
    const given = headers[FAKE_SIGNATURE_HEADER];
    if (!given || !/^[0-9a-f]+$/i.test(given)) throw webhookSignatureInvalid();
    const expected = Buffer.from(this.sign(rawBody), 'hex');
    const actual = Buffer.from(given, 'hex');
    // timingSafeEqual throws on unequal lengths: a short or long header is a bad signature, not a 500.
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw webhookSignatureInvalid();

    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return null; // signed but unreadable: ignorable, never applied
    }
    const body = fakeWebhookSchema.safeParse(json);
    if (!body.success) return null;
    if (body.data.status === 'paid') {
      const paidAt = new Date(body.data.paidAt);
      this.paid.set(body.data.reference, { reference: body.data.reference, status: 'SUCCESS', amountKes: body.data.amountKes, currency: body.data.currency, paidAt, reason: null });
    }
    return {
      eventId: body.data.id,
      reference: body.data.reference,
      amountKes: body.data.amountKes,
      currency: body.data.currency,
      paid: body.data.status === 'paid',
      method: body.data.method,
      paidAt: new Date(body.data.paidAt),
    };
  }
}
