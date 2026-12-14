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

/**
 * Companies read per call, and the time after which a call starts no new company. Mutable for the e2e test only, which
 * shrinks the budget to prove the early stop (no other code writes them).
 */
export const JOB_LIMITS = { companiesPerCall: 25, callBudgetMs: 20_000 };
/** One company's transaction (the import commit's precedent is 120 s; a reconcile reads, it never writes). */
export const JOB_COMPANY_TIMEOUT_MS = 60_000;

/**
 * `jobRunBodySchema` (packages/shared/src/schemas/jobs.ts) keeps `cursor` an opaque string of at most 200 characters,
 * so a later job may page by something else. The company paging here needs it to be the last company id a call
 * passed: re-parsed as a uuid (422 otherwise), or the keyset read would fail at the database.
 */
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
 * Each call is stateless: `prepare`, then `runGlobal` on the call with no cursor, then up to `JOB_LIMITS.companiesPerCall`
 * companies after the cursor (fewer once `JOB_LIMITS.callBudgetMs` has passed), each in its own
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
    // Every name in JOB_NAMES is registered (JobsModule); kept for a name added before its runner.
    if (!runner) throw DomainException.notFound('job');
    const cursor = companyCursor.parse(body).cursor ?? null;
    const requestId = req.requestId;

    const state = (await runner.prepare?.()) ?? {};
    let findings = 0;
    if (cursor === null && runner.runGlobal) findings += (await runner.runGlobal(state, requestId ? { requestId } : {})).findings;

    const skip = new Set(getEnv().JOBS_SKIP_COMPANY_IDS);
    const { companiesPerCall, callBudgetMs } = JOB_LIMITS;
    const page = await this.directory.listCompanyIdsAfter(cursor, companiesPerCall + 1);
    const started = performance.now();
    let processed = 0;
    let passed = 0;
    let last: string | null = null;
    let outOfTime = false;
    for (const companyId of page.slice(0, companiesPerCall)) {
      if (processed > 0 && performance.now() - started >= callBudgetMs) {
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
        // After the commit: the company's locks are released before any alert or email is sent. Awaited, so a call
        // answers once its companies' emails went out (the next call, or the next run, sees them stamped).
        try {
          await result.afterCommit?.();
        } catch (err) {
          this.logger.error(`job ${job} alerting failed company=${companyId}`, safeTrace(err));
        }
      } catch (err) {
        this.logger.error(`job ${job} failed company=${companyId}`, safeTrace(err));
        getErrorReporter().report(err, { companyId, ...(requestId ? { requestId } : {}) });
        findings += 1;
      }
      processed += 1;
    }

    const more = outOfTime || page.length > companiesPerCall;
    this.logger.log(`job ${job} processed=${processed} passed=${passed} findings=${findings} more=${more}`);
    return { job, processed, findings, nextCursor: more ? last : null };
  }
}
