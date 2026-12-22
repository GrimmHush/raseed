import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ERROR_CODES, ProjectStatus, type CheckoutInput, type PlanIdValue } from '@raseed/shared';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { tenantCreate } from '../tenancy/tenant-create';
import { BillingService } from './billing.service';
import { checkoutItems, type PaddlePurchase } from './paddle-purchase';
import { callerLocale } from '../reports/caller-locale';
import { billingPageUrl, payPageUrl } from './paddle-urls';
import { chargingSubscriptions } from './paddle-view';
import type { PaySession } from './payments.service';
import { PlanPricesService } from './plan-prices.service';
import { PADDLE } from './providers/paddle-events';
import { PaddleClient } from './providers/paddle.client';
import { providerUnavailable } from './providers/payment-provider';

const HOUR_MS = 3_600_000;
/** Each checkout is a row that stays and a call to Paddle, whose rate limit every company shares. */
export const CHECKOUTS_PER_HOUR = 10;

/** M31 (D-201): opens a Paddle checkout for a new subscription. Nothing here grants access: only the webhook does. */
@Injectable()
export class PaddleCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly entitlements: EntitlementsService,
    private readonly prices: PlanPricesService,
    private readonly paddle: PaddleClient,
    private readonly clock: Clock,
  ) {}

  publicConfig(): { environment: 'sandbox' | 'live'; clientToken: string; returnUrl: string } {
    const env = getEnv();
    if (!this.paddle.enabled() || !env.PADDLE_ENV || !env.PADDLE_CLIENT_TOKEN) throw providerUnavailable();
    return { environment: env.PADDLE_ENV, clientToken: env.PADDLE_CLIENT_TOKEN, returnUrl: billingPageUrl() };
  }

  /**
   * One transaction checks the session and the purchase and records the checkout (OPEN, with our reference); after it
   * commits, Paddle creates its transaction. If Paddle fails, or the last write is lost, the OPEN row stays and grants
   * nothing: a payment that arrives anyway still finds the company by the reference.
   */
  async start(input: CheckoutInput, session: PaySession): Promise<{ url: string }> {
    if (!this.paddle.enabled()) throw providerUnavailable();
    const reference = `rsd_${randomUUID().replace(/-/g, '')}`;
    const purchase = await this.prisma.runInTenant(
      session.partial,
      async (db) => {
        await TenantSessionCheck.verify(db, session.auth, session.gate); // a stale token is 401 first
        // Before the company lock (the lock order of BillingService.applyPayment). Refuses a plan the company does not fit.
        await this.billing.quote({ kind: 'SUBSCRIPTION', planId: input.planId, interval: input.interval });
        await this.entitlements.lockCompany();
        const sub = await db.subscription.findFirst({ select: { status: true, extraProjects: true } });
        const charging = await chargingSubscriptions(db);
        // A second subscription would charge the card twice. An ACTIVE company has already paid for its period.
        if (charging.length > 0 || sub?.status === 'ACTIVE') {
          throw DomainException.conflict(ERROR_CODES.BILLING_ACTION_UNAVAILABLE, { status: sub?.status, reason: 'ALREADY_SUBSCRIBED' });
        }
        const since = new Date(this.clock.now().getTime() - HOUR_MS);
        const recent = await db.providerTransactionRecord.count({ where: { provider: PADDLE, reference: { not: null }, createdAt: { gt: since } } });
        if (recent >= CHECKOUTS_PER_HOUR) throw new DomainException(ERROR_CODES.RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
        const seats = await db.project.aggregate({ where: { status: ProjectStatus.ACTIVE }, _sum: { extraSeats: true } });
        const wanted: PaddlePurchase = {
          planId: input.planId as PlanIdValue,
          interval: input.interval,
          extraSeats: seats._sum.extraSeats ?? 0,
          extraProjects: sub?.extraProjects ?? 0,
        };
        const prices = await this.prices.priceAt(input.planId, input.interval, this.clock.now());
        await db.providerTransactionRecord.create({
          data: tenantCreate<Prisma.ProviderTransactionRecordUncheckedCreateInput>({
            provider: PADDLE,
            status: 'OPEN',
            reference,
            requested: { ...wanted },
            createdAt: this.clock.now(),
          }),
          select: { id: true },
        });
        return { wanted, prices, locale: await callerLocale(this.prisma) };
      },
      { retryOnDeadlock: 1 },
    );

    const transactionId = await this.paddle.createTransaction(checkoutItems(purchase.wanted, purchase.prices, this.paddle.productIds()), reference);
    await this.prisma.runInTenant(session.partial, (db) =>
      db.providerTransactionRecord.updateMany({ where: { provider: PADDLE, reference, status: 'OPEN' }, data: { transactionId } }),
    );
    return { url: payPageUrl(transactionId, purchase.locale) };
  }
}
