import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ERROR_CODES, type PayInvoiceInput, type PayInvoiceResult } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { providerUnavailable } from './providers/payment-provider';
import { PaymentProviderRegistry } from './providers/provider.registry';

/** `rsd_<invoice uuid without dashes>_<attempt n>` (D-052). At most 4 + 32 + 1 + digits: well under 100. */
export function providerReference(invoiceId: string, attempt: number): string {
  return `rsd_${invoiceId.replace(/-/g, '')}_${attempt}`;
}

/**
 * D-052: `POST /billing/invoices/:id/pay`. Runs in the request's tenant transaction (MANAGEMENT,
 * `@AllowWhenReadOnly()`: a READ_ONLY or CANCELLED company must be able to pay).
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly providers: PaymentProviderRegistry,
  ) {}

  /**
   * Records a new attempt with a fresh provider reference, points the invoice at it, and asks the
   * provider to start the payment. A later attempt replaces the invoice's reference; the earlier
   * ones stay in `payment_attempts`, so a webhook for any of them still finds the invoice.
   *
   * The company lock serialises attempts, so the attempt number cannot collide. This route is
   * exempt from the read-only gate, so nothing has resolved the subscription before it, and nothing
   * here does: no subscription row lock is taken (see `BillingService.applyPayment` on lock order).
   *
   * The provider is called inside the transaction. For the fake that is free; for a real provider
   * (Task 5c) a rollback after the provider accepted leaves a provider-side charge whose reference
   * the webhook will not find (UNMATCHED, visible to the platform admin).
   */
  async pay(invoiceId: string, input: PayInvoiceInput): Promise<PayInvoiceResult> {
    const provider = this.providers.active();
    if (!provider) throw providerUnavailable();

    await this.entitlements.lockCompany();
    const db = this.prisma.db;
    const invoice = await db.invoice.findFirst({ where: { id: invoiceId }, select: { id: true, status: true, amountKes: true } });
    if (!invoice) throw DomainException.notFound('invoice');
    if (invoice.status !== 'OPEN') throw DomainException.conflict(ERROR_CODES.INVOICE_NOT_PAYABLE, { status: invoice.status });

    let email: string | null = null;
    if (provider.requiresEmail) {
      const user = await db.user.findFirst({ where: { id: requireUserId() }, select: { email: true } });
      email = user?.email ?? input.email ?? null;
      if (!email) throw new DomainException(ERROR_CODES.BILLING_EMAIL_REQUIRED, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    const attempt = (await db.paymentAttempt.count({ where: { invoiceId } })) + 1;
    const reference = providerReference(invoiceId, attempt);
    await db.paymentAttempt.create({
      data: tenantCreate<Prisma.PaymentAttemptUncheckedCreateInput>({ invoiceId, provider: provider.id, providerRef: reference }),
      select: { id: true },
    });
    await db.invoice.updateMany({ where: { id: invoiceId, status: 'OPEN' }, data: { provider: provider.id, providerRef: reference } });

    return provider.initiate({
      invoiceId,
      reference,
      amountKes: invoice.amountKes,
      method: input.method,
      ...(input.phone ? { phone: input.phone } : {}),
      email,
      callbackUrl: `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/billing?ref=${encodeURIComponent(reference)}`,
    });
  }
}
