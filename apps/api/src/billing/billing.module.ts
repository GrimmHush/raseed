import { Module } from '@nestjs/common';
import { SubscriptionService } from './subscription.service';

/** M6 billing. Task 2: the subscription state machine's write-through (D-048). */
@Module({ providers: [SubscriptionService], exports: [SubscriptionService] })
export class BillingModule {}
