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
  runCompany(companyId: string, state: JobCallState): Promise<{ findings: number }>;
  runGlobal?(state: JobCallState): Promise<{ findings: number }>;
}

/** The injection token of the registered runners (`JobsModule`); Tasks 8 and 9 add theirs to it. */
export const JOB_RUNNERS = Symbol('JOB_RUNNERS');
