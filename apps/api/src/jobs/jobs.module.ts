import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { PlatformDirectoryModule } from '../platform/platform-directory.module';
import { ValuationModule } from '../valuation/valuation.module';
import { JOB_RUNNERS, type JobRunner } from './job-runner';
import { JobsController } from './jobs.controller';
import { JobsTokenGuard } from './jobs-token.guard';
import { LedgerReconcileJob } from './ledger-reconcile';
import { PaystackReconcileJob } from './paystack-reconcile';

/**
 * The scheduled-job route (M15, C17, D-122). Each job is a `JobRunner` in JOB_RUNNERS; a job named in `JOB_NAMES`
 * but not registered here answers 404 (billing-sweep: Task 9). paystack-reconcile (Task 8, D-124) reads the payment
 * provider BillingModule exports.
 */
@Module({
  imports: [BillingModule, PlatformDirectoryModule, ValuationModule],
  controllers: [JobsController],
  providers: [
    JobsTokenGuard,
    LedgerReconcileJob,
    PaystackReconcileJob,
    {
      provide: JOB_RUNNERS,
      inject: [LedgerReconcileJob, PaystackReconcileJob],
      useFactory: (ledger: LedgerReconcileJob, paystack: PaystackReconcileJob): JobRunner[] => [ledger, paystack],
    },
  ],
})
export class JobsModule {}
