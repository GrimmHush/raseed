import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { PlatformDirectoryModule } from '../platform/platform-directory.module';
import { ValuationModule } from '../valuation/valuation.module';
import { BillingSweepJob } from './billing-sweep';
import { JOB_RUNNERS, type JobRunner } from './job-runner';
import { JobsController } from './jobs.controller';
import { JobsTokenGuard } from './jobs-token.guard';
import { LedgerReconcileJob } from './ledger-reconcile';
import { PaystackReconcileJob } from './paystack-reconcile';

/**
 * The scheduled-job route (M15, C17, D-122). Each job is a `JobRunner` in JOB_RUNNERS; a job named in `JOB_NAMES`
 * but not registered here answers 404. paystack-reconcile (Task 8, D-124) reads the payment provider BillingModule
 * exports; billing-sweep (Task 9, D-125) its subscription resolver and billing-notice sender.
 */
@Module({
  imports: [BillingModule, PlatformDirectoryModule, ValuationModule],
  controllers: [JobsController],
  providers: [
    JobsTokenGuard,
    LedgerReconcileJob,
    PaystackReconcileJob,
    BillingSweepJob,
    {
      provide: JOB_RUNNERS,
      inject: [LedgerReconcileJob, PaystackReconcileJob, BillingSweepJob],
      useFactory: (ledger: LedgerReconcileJob, paystack: PaystackReconcileJob, sweep: BillingSweepJob): JobRunner[] => [ledger, paystack, sweep],
    },
  ],
})
export class JobsModule {}
