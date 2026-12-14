import { Module } from '@nestjs/common';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { PlatformDirectoryModule } from '../platform/platform-directory.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { FakeProviderOnly, PaymentWebhookController } from './payment-webhook.controller';
import { PaymentWebhookService } from './payment-webhook.service';
import { PaymentsService } from './payments.service';
import { PlanPricesService } from './plan-prices.service';
import { PaymentProviderRegistry } from './providers/provider.registry';
import { SubscriptionService } from './subscription.service';

/**
 * M6 billing: the subscription state machine's write-through (D-048) and the billing domain (D-050,
 * D-051), and payments through a provider with idempotent webhooks (D-052). Imported by ProjectsModule for invoice voiding, so it must never import ProjectsModule.
 */
@Module({
  imports: [EntitlementsModule, PlatformDirectoryModule],
  controllers: [BillingController, PaymentWebhookController],
  providers: [SubscriptionService, PlanPricesService, BillingService, PaymentProviderRegistry, PaymentsService, PaymentWebhookService, FakeProviderOnly],
  exports: [SubscriptionService, BillingService, PlanPricesService],
})
export class BillingModule {}
