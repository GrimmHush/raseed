import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { PlatformDirectoryService, type AttemptOwner } from '../platform/platform-directory.service';
import { PrismaService } from '../prisma/prisma.service';
import { systemTenantContext } from '../tenancy/tenant-context';
import { BillingNoticesService } from './billing-notices.service';
import { BillingService, type PaymentOutcome } from './billing.service';
import { FAKE_SIGNATURE_HEADER, type FakeWebhookBody } from './providers/fake.provider';
import type { ParsedWebhook, PaymentProvider } from './providers/payment-provider';
import { PaymentProviderRegistry } from './providers/provider.registry';

/** What a webhook did, as written to `payment_events.outcome` (D-052, A1). */
export type WebhookOutcome = 'APPLIED' | 'UNAPPLIED' | 'DUPLICATE' | 'UNMATCHED' | 'IGNORED';

/**
 * Postgres 40P01, as Prisma reports it from an interactive transaction. P2034 ("write conflict or a
 * deadlock") is accepted too, though it also covers serialization failures: harmless here, because the
 * caller retries only once and the apply is idempotent by the payment row (A1).
 */
export function isDeadlock(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'P2034' || code === '40P01') return true;
  const message = error instanceof Error ? error.message : '';
  return /40P01|deadlock detected/i.test(message);
}

/**
 * D-052 with A1: the provider-neutral webhook flow, shared by `POST /billing/webhooks/:provider` and
 * the fake provider's `POST /billing/fake/complete` (which calls `handle`, never an HTTP self-call).
 *
 *   parseWebhook (bad signature: 401, nothing recorded; null: IGNORED)
 *   -> payment_events RECEIVED (a replayed (provider, eventId) is NOT a stop signal)
 *   -> findAttemptByRef (none: UNMATCHED)
 *   -> currency not KES or not paid: IGNORED
 *   -> runInTenant(system context) -> BillingService.applyPayment (idempotent by the payment row)
 *   -> after commit, payment_events outcome APPLIED | UNAPPLIED | DUPLICATE.
 *
 * A crash between the commit and the outcome update leaves RECEIVED; the provider's retry re-runs
 * the apply, which answers DUPLICATE. The raw body is never logged: provider, event id, reference.
 */
@Injectable()
export class PaymentWebhookService {
  private readonly logger = new Logger(PaymentWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly billing: BillingService,
    private readonly directory: PlatformDirectoryService,
    private readonly providers: PaymentProviderRegistry,
    private readonly notices: BillingNoticesService,
  ) {}

  async handle(
    providerId: string,
    rawBody: Buffer,
    headers: Record<string, string | undefined>,
    requestId?: string,
  ): Promise<{ outcome: WebhookOutcome }> {
    const provider = this.providers.byId(providerId);
    if (!provider) throw DomainException.notFound('payment provider');

    const event = provider.parseWebhook(rawBody, headers);
    if (!event) {
      // An event type the app ignores carries no event id we read; key it by the body's hash so a
      // replay of the same bytes is one row.
      const eventId = `ignored:${createHash('sha256').update(rawBody).digest('hex').slice(0, 48)}`;
      await this.directory.recordEvent({ provider: provider.id, eventId, reference: null, outcome: 'IGNORED' });
      this.logger.log(`webhook ignored provider=${provider.id} eventId=${eventId}`);
      return { outcome: 'IGNORED' };
    }

    await this.directory.recordEvent({ provider: provider.id, eventId: event.eventId, reference: event.reference, outcome: 'RECEIVED' });
    const { outcome, original, receipt } = await this.decide(provider, event, requestId);
    if (outcome === 'DUPLICATE') {
      // A replay never overwrites what the event already records. Only a row a crash left at RECEIVED
      // (the first delivery committed but its outcome update was lost) gets the first payment's real
      // outcome. DUPLICATE stays this delivery's own answer, returned and logged.
      await this.directory.updateEventOutcome(provider.id, event.eventId, original ?? 'APPLIED', { onlyIf: 'RECEIVED' });
    } else {
      await this.directory.updateEventOutcome(provider.id, event.eventId, outcome);
    }
    this.logger.log(`webhook provider=${provider.id} eventId=${event.eventId} reference=${event.reference} outcome=${outcome}`);
    // C20 (D-125): the receipt, after the payment's commit AND the event's outcome write (fix round 1), so a slow email
    // provider never delays the record. Only the delivery that applied it sends (a replay is DUPLICATE); a failed send
    // never fails the webhook (sendReceipt never throws) and is retried by the billing sweep.
    if (receipt) await this.notices.sendReceipt(receipt.companyId, receipt.paymentId, requestId);
    return { outcome };
  }

  /**
   * `POST /billing/fake/complete` (fake provider only): builds the webhook the fake would send for
   * this attempt, for the invoice's amount, signs it with FAKE_PAYMENT_SECRET, and hands it to
   * `handle` exactly as the HTTP route would.
   */
  async completeFake(reference: string, requestId?: string): Promise<{ outcome: WebhookOutcome }> {
    const fake = this.providers.fake();
    if (!fake) throw DomainException.notFound('route');
    const owner = await this.directory.findAttemptByRef(fake.id, reference);
    if (!owner) throw DomainException.notFound('payment attempt');
    // The amount is read as the tenant, in a system context: the platform role's reads stay in
    // PlatformDirectoryService, with its call count.
    const invoice = await this.prisma.runInTenant(systemTenantContext(owner.companyId, requestId), (db) =>
      db.invoice.findFirst({ where: { id: owner.invoiceId }, select: { amountKes: true } }),
    );
    if (!invoice) throw DomainException.notFound('invoice');

    const body: FakeWebhookBody = {
      id: randomUUID(),
      reference,
      amountKes: invoice.amountKes,
      currency: 'KES',
      status: 'paid',
      method: fake.methodFor(reference),
      paidAt: this.clock.now().toISOString(),
    };
    const raw = Buffer.from(JSON.stringify(body), 'utf8');
    return this.handle(fake.id, raw, { [FAKE_SIGNATURE_HEADER]: fake.sign(raw) }, requestId);
  }

  /** The delivery's outcome, and for a replay what the first delivery's payment did. */
  private async decide(
    provider: PaymentProvider,
    event: ParsedWebhook,
    requestId: string | undefined,
  ): Promise<{ outcome: WebhookOutcome; original?: 'APPLIED' | 'UNAPPLIED'; receipt?: { companyId: string; paymentId: string } }> {
    const owner = await this.directory.findAttemptByRef(provider.id, event.reference);
    if (!owner) return { outcome: 'UNMATCHED' };
    if (event.currency !== 'KES' || !event.paid) return { outcome: 'IGNORED' };
    const result = await this.apply(provider, event, owner, requestId);
    if (result.outcome === 'APPLIED') return { outcome: 'APPLIED', receipt: { companyId: owner.companyId, paymentId: result.paymentId } };
    return result.outcome === 'DUPLICATE' ? { outcome: 'DUPLICATE', original: result.original } : { outcome: result.outcome };
  }

  /**
   * One retry on 40P01. `applyPayment` resolves the subscription before the company lock, the order
   * the read-only gate uses, so a boundary-crossing write cannot deadlock with it; the retry covers
   * anything that still does (a whole-transaction retry is safe: A1 makes the apply idempotent).
   */
  private async apply(provider: PaymentProvider, event: ParsedWebhook, owner: AttemptOwner, requestId: string | undefined): Promise<PaymentOutcome> {
    const run = () =>
      this.prisma.runInTenant(systemTenantContext(owner.companyId, requestId), () =>
        this.billing.applyPayment(owner.invoiceId, {
          amountKes: event.amountKes,
          method: event.method,
          provider: provider.id,
          providerRef: event.reference,
          providerEventId: event.eventId,
          paidAt: event.paidAt,
          recordedById: null,
        }),
      );
    try {
      return await run();
    } catch (error) {
      if (!isDeadlock(error)) throw error;
      this.logger.warn(`webhook deadlock, retrying once provider=${provider.id} eventId=${event.eventId} reference=${event.reference}`);
      return run();
    }
  }
}
