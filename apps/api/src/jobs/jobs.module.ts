import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { LegalModule } from '../legal/legal.module';
import { PlatformDirectoryModule } from '../platform/platform-directory.module';
import { ValuationModule } from '../valuation/valuation.module';
import { BillingSweepJob } from './billing-sweep';
import { JOB_RUNNERS, type JobRunner } from './job-runner';
import { JobsController } from './jobs.controller';
import { JobsTokenGuard } from './jobs-token.guard';
import { LedgerReconcileJob } from './ledger-reconcile';
import { MetricsRollupJob } from './metrics-rollup';
import { PaddleReconcileJob } from './paddle-reconcile';
import { PaystackReconcileJob } from './paystack-reconcile';
import { TermsNoticeJob } from './terms-notice';

/**
 * The scheduled-job route (M15, C17, D-122). Each job is a `JobRunner` in JOB_RUNNERS; a job named in `JOB_NAMES`
 * but not registered here answers 404. paystack-reconcile (Task 8, D-124) reads the payment provider BillingModule
 * exports; paddle-reconcile (M31, D-203) its Paddle client and card subscriptions; billing-sweep (Task 9, D-125) its subscription resolver and billing-notice sender; terms-notice (M17, O2) the
 * billing-notice sender and LegalModule's Terms versions; metrics-rollup (M18 Task 7, D-170) only the tenant client.
 */
@Module({
  imports: [BillingModule, LegalModule, PlatformDirectoryModule, ValuationModule],
  controllers: [JobsController],
  providers: [
    JobsTokenGuard,
    LedgerReconcileJob,
    PaystackReconcileJob,
    PaddleReconcileJob,
    BillingSweepJob,
    TermsNoticeJob,
    MetricsRollupJob,
    {
      provide: JOB_RUNNERS,
      inject: [LedgerReconcileJob, PaystackReconcileJob, PaddleReconcileJob, BillingSweepJob, TermsNoticeJob, MetricsRollupJob],
      useFactory: (
        ledger: LedgerReconcileJob,
        paystack: PaystackReconcileJob,
        paddle: PaddleReconcileJob,
        sweep: BillingSweepJob,
        terms: TermsNoticeJob,
        metrics: MetricsRollupJob,
      ): JobRunner[] => [ledger, paystack, paddle, sweep, terms, metrics],
    },
  ],
})
export class JobsModule {}
