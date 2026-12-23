import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { LegalModule } from '../legal/legal.module';
import { PlatformDirectoryModule } from '../platform/platform-directory.module';
import { PdfModule } from '../reports/pdf/pdf.module';
import { BillingNoticesService } from './billing-notices.service';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { FakeProviderOnly, PaymentWebhookController } from './payment-webhook.controller';
import { PaymentWebhookService } from './payment-webhook.service';
import { PaddleBillingController } from './paddle-billing.controller';
import { PaddleCheckoutService } from './paddle-checkout.service';
import { PaddleSubscriptionService } from './paddle-subscription.service';
import { PaddleWebhookService } from './paddle-webhook.service';
import { PaymentsService } from './payments.service';
import { PlanPricesService } from './plan-prices.service';
import { PaddleClient } from './providers/paddle.client';
import { PaymentProviderRegistry } from './providers/provider.registry';
import { SubscriptionService } from './subscription.service';

/**
 * M6 billing: the subscription state machine's write-through (D-048) and the billing domain (D-050,
 * D-051), and payments through a provider with idempotent webhooks (D-052). Imported by ProjectsModule for invoice voiding, so it must never import ProjectsModule.
 */
@Module({
  imports: [EntitlementsModule, PlatformDirectoryModule, EmailModule, PdfModule, LegalModule],
  controllers: [BillingController, PaddleBillingController, PaymentWebhookController],
  providers: [SubscriptionService, PlanPricesService, BillingNoticesService, BillingService, PaymentProviderRegistry, PaymentsService, PaymentWebhookService, FakeProviderOnly, PaddleClient, PaddleCheckoutService, PaddleSubscriptionService, PaddleWebhookService],
  // PaymentProviderRegistry: the one provider instance, also read by the Paystack reconciliation (JobsModule, D-124).
  // BillingNoticesService: the billing email sent-log, also driven by the billing sweep (JobsModule) and the platform's
  // manual payments (D-125).
  exports: [SubscriptionService, BillingService, PlanPricesService, PaymentProviderRegistry, BillingNoticesService, PaymentsService, PaddleClient, PaddleSubscriptionService],
})
export class BillingModule {}
