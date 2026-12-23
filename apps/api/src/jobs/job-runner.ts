import type { JobName } from '@raseed/shared';

/** What one HTTP call of a job builds once (`prepare`) and hands to every company it runs. Never kept between calls. */
export type JobCallState = Record<string, unknown>;

/**
 * One scheduled job behind `POST /jobs/:job` (M15, C17, D-122). The controller owns paging, the skip list and the
 * tenant transaction: `runCompany` runs inside `runInTenant(systemTenantContext(companyId))`, as the app role under
 * RLS, so `prisma.db` is that company's transaction. `runGlobal` runs once per run, on the call whose cursor is null.
 */
export interface JobRunner {
  readonly name: JobName;
  prepare?(): Promise<JobCallState>;
  runCompany(companyId: string, state: JobCallState): Promise<JobCompanyResult>;
  runGlobal?(state: JobCallState, ctx: JobRunContext): Promise<{ findings: number }>;
}

/** What `runGlobal` knows of the HTTP call (it runs outside any tenant context, so `currentTenant()` has nothing). */
export interface JobRunContext {
  requestId?: string;
}

/**
 * One company's result. `afterCommit` runs once the company's transaction has committed and its locks are released
 * (the controller calls and awaits it): alerts and the billing sweep's emails (Task 9) go out from there, never while a
 * lock is held. A throw or rejection from it is logged only.
 */
export interface JobCompanyResult {
  findings: number;
  afterCommit?: () => void | Promise<void>;
}

/** The injection token of the registered runners (`JobsModule`): ledger-reconcile, paystack-reconcile, paddle-reconcile, billing-sweep, terms-notice, metrics-rollup. */
export const JOB_RUNNERS = Symbol('JOB_RUNNERS');
