import { performance } from 'node:perf_hooks';
import { Body, Controller, HttpCode, Inject, Logger, Param, Post, Req, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { jobNameSchema, jobRunBodySchema, type JobName, type JobRunBody, type JobRunResult } from '@raseed/shared';
import { z } from 'zod';
import { Public } from '../auth/decorators/public.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { getErrorReporter } from '../common/errors/error-reporter';
import { safeTrace } from '../common/errors/safe-error';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SKIP_TENANT_THROTTLERS } from '../common/throttle/tenant-throttle';
import { getEnv } from '../config/env';
import { PlatformDirectoryService } from '../platform/platform-directory.service';
import { PrismaService } from '../prisma/prisma.service';
import { systemTenantContext } from '../tenancy/tenant-context';
import { JOB_RUNNERS, type JobRunner } from './job-runner';
import { JobsTokenGuard } from './jobs-token.guard';

/** Companies read per call; the call also stops starting new ones after JOB_CALL_BUDGET_MS. */
export const JOB_COMPANIES_PER_CALL = 25;
export const JOB_CALL_BUDGET_MS = 20_000;
/** One company's transaction (the import commit's precedent is 120 s; a reconcile reads, it never writes). */
export const JOB_COMPANY_TIMEOUT_MS = 60_000;

/** The company cursor is the last company id a call passed: a uuid, or the keyset read would fail at the database. */
const companyCursor = z.object({ cursor: z.string().uuid().optional() });

/**
 * `POST /jobs/:job` (M15, O2, C17, A1, D-122): the scheduled work the `backup` cron runs over Railway's private
 * network after each backup.
 *
 * `@Public()` to the tenant guard and `JobsTokenGuard` instead: no tenant session, so no tenant transaction opens for
 * the request (the interceptor skips unauthenticated requests, as for the payment webhooks), no subscription or
 * password gate applies, and no tenant bucket counts it (`@SkipThrottle(SKIP_TENANT_THROTTLERS)`). The guard answers
 * 404 while `JOBS_TOKEN` is unset and 401 to anything else, before the body is parsed.
 *
 * Each call is stateless: `prepare`, then `runGlobal` on the call with no cursor, then up to JOB_COMPANIES_PER_CALL
 * companies after the cursor (fewer once JOB_CALL_BUDGET_MS has passed), each in its own
 * `runInTenant(systemTenantContext(companyId))`. Companies in JOBS_SKIP_COMPANY_IDS are passed over (P-c). A company
 * whose run throws is logged, reported, counted as one finding, and the call goes on: one broken company must not stop
 * every company after it from being checked, run after run.
 */
@SkipThrottle(SKIP_TENANT_THROTTLERS)
@Controller('jobs')
export class JobsController {
  private readonly logger = new Logger('Jobs');

  constructor(
    @Inject(JOB_RUNNERS) private readonly runners: readonly JobRunner[],
    private readonly prisma: PrismaService,
    private readonly directory: PlatformDirectoryService,
  ) {}

  @Post(':job')
  @Public()
  @UseGuards(JobsTokenGuard)
  @HttpCode(200)
  async run(
    @Param('job', new ZodValidationPipe(jobNameSchema)) job: JobName,
    @Body(new ZodValidationPipe(jobRunBodySchema)) body: JobRunBody,
    @Req() req: Request,
  ): Promise<JobRunResult> {
    const runner = this.runners.find((r) => r.name === job);
    // Named but not built yet (paystack-reconcile is Task 8's, billing-sweep Task 9's).
    if (!runner) throw DomainException.notFound('job');
    const cursor = companyCursor.parse(body).cursor ?? null;
    const requestId = req.requestId;

    const state = (await runner.prepare?.()) ?? {};
    let findings = 0;
    if (cursor === null && runner.runGlobal) findings += (await runner.runGlobal(state)).findings;

    const skip = new Set(getEnv().JOBS_SKIP_COMPANY_IDS);
    const page = await this.directory.listCompanyIdsAfter(cursor, JOB_COMPANIES_PER_CALL + 1);
    const started = performance.now();
    let processed = 0;
    let passed = 0;
    let last: string | null = null;
    let outOfTime = false;
    for (const companyId of page.slice(0, JOB_COMPANIES_PER_CALL)) {
      if (processed > 0 && performance.now() - started >= JOB_CALL_BUDGET_MS) {
        outOfTime = true;
        break;
      }
      last = companyId;
      passed += 1;
      if (skip.has(companyId)) continue;
      try {
        const result = await this.prisma.runInTenant(systemTenantContext(companyId, requestId), () => runner.runCompany(companyId, state), {
          timeoutMs: JOB_COMPANY_TIMEOUT_MS,
        });
        findings += result.findings;
      } catch (err) {
        this.logger.error(`job ${job} failed company=${companyId}`, safeTrace(err));
        getErrorReporter().report(err, { companyId, ...(requestId ? { requestId } : {}) });
        findings += 1;
      }
      processed += 1;
    }

    const more = outOfTime || page.length > JOB_COMPANIES_PER_CALL;
    this.logger.log(`job ${job} processed=${processed} passed=${passed} findings=${findings} more=${more}`);
    return { job, processed, findings, nextCursor: more ? last : null };
  }
}
