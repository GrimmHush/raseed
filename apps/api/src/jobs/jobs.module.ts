import { Module } from '@nestjs/common';
import { PlatformDirectoryModule } from '../platform/platform-directory.module';
import { ValuationModule } from '../valuation/valuation.module';
import { JOB_RUNNERS, type JobRunner } from './job-runner';
import { JobsController } from './jobs.controller';
import { JobsTokenGuard } from './jobs-token.guard';
import { LedgerReconcileJob } from './ledger-reconcile';

/**
 * The scheduled-job route (M15, C17, D-122). Each job is a `JobRunner` in JOB_RUNNERS; a job named in `JOB_NAMES`
 * but not registered here answers 404 (paystack-reconcile: Task 8; billing-sweep: Task 9).
 */
@Module({
  imports: [PlatformDirectoryModule, ValuationModule],
  controllers: [JobsController],
  providers: [
    JobsTokenGuard,
    LedgerReconcileJob,
    { provide: JOB_RUNNERS, inject: [LedgerReconcileJob], useFactory: (ledger: LedgerReconcileJob): JobRunner[] => [ledger] },
  ],
})
export class JobsModule {}
