import { Module } from '@nestjs/common';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { SubscriptionService } from './subscription.service';

/**
 * M6 billing: the subscription state machine's write-through (D-048) and the billing domain (D-050,
 * D-051). Imported by ProjectsModule for invoice voiding, so it must never import ProjectsModule.
 */
@Module({
  imports: [EntitlementsModule],
  controllers: [BillingController],
  providers: [SubscriptionService, BillingService],
  exports: [SubscriptionService, BillingService],
})
export class BillingModule {}
