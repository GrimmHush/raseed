import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ERROR_CODES, type PayInvoiceInput, type PayInvoiceResult } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessPayload } from '../auth/token.service';
import { requireUserId, type TenantContext } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { TenantSessionCheck, type SubscriptionGate } from '../tenancy/tenant-session-check';
import { mpesaPhoneRequired, providerUnavailable, type InitiateRequest } from './providers/payment-provider';
import { PaymentProviderRegistry } from './providers/provider.registry';

/** `rsd_<invoice uuid without dashes>_<attempt n>` (D-052). At most 4 + 32 + 1 + digits: well under 100. */
export function providerReference(invoiceId: string, attempt: number): string {
  return `rsd_${invoiceId.replace(/-/g, '')}_${attempt}`;
}

/** What a `@ManualTenantTransaction` route hands the service so it can open its own transaction (A5). */
export interface PaySession {
  partial: Omit<TenantContext, 'db'>;
  auth: AccessPayload;
  gate: SubscriptionGate;
}

/**
 * D-052: `POST /billing/invoices/:id/pay` (MANAGEMENT, `@AllowWhenReadOnly()`: a READ_ONLY or
 * CANCELLED company must be able to pay). A `@ManualTenantTransaction` route (Task 5c): the
 * provider's HTTP call is made after the database work has committed, never inside a transaction.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly providers: PaymentProviderRegistry,
  ) {}

  /**
   * Records a new attempt with a fresh provider reference, points the invoice at it, commits, and
   * only then asks the provider to start the payment. A later attempt replaces the invoice's
   * reference; the earlier ones stay in `payment_attempts`, so a webhook for any of them still
   * finds the invoice.
   *
   * One short transaction (the route is manual, so nothing else opened one): the session check
   * (`TenantSessionCheck.verify`, with the route's `exempt` gate: no subscription lookup, as before),
   * then the company lock, which serialises attempts so the attempt number cannot collide. This
   * route is exempt from the read-only gate, so nothing resolves the subscription and no subscription
   * row lock is taken (see `BillingService.applyPayment` on lock order).
   *
   * Then `initiate`, outside any transaction (a Paystack call may take up to 10 s; no pooled
   * connection or company lock is held meanwhile). If it fails, the committed attempt remains: a
   * later attempt gets n+1, and a late webhook for this reference is still matched.
   */
  async pay(invoiceId: string, input: PayInvoiceInput, session: PaySession): Promise<PayInvoiceResult> {
    const provider = this.providers.active();
    if (!provider) throw providerUnavailable();

    const request = await this.prisma.runInTenant(session.partial, async (db): Promise<InitiateRequest> => {
      await TenantSessionCheck.verify(db, session.auth, session.gate); // a stale token is 401 first
      if (input.method === 'MPESA' && provider.requiresMpesaPhone && !input.phone) throw mpesaPhoneRequired();
      await this.entitlements.lockCompany();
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

      return {
        invoiceId,
        reference,
        amountKes: invoice.amountKes,
        method: input.method,
        ...(input.phone ? { phone: input.phone } : {}),
        email,
        callbackUrl: `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/settings/billing?ref=${encodeURIComponent(reference)}`,
      };
    });

    // Committed: the provider call holds no transaction.
    return provider.initiate(request);
  }
}
