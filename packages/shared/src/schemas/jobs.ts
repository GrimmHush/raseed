import { z } from 'zod';

/**
 * M15 (C17, A1, D-122): the scheduled jobs the `backup` cron runs through `POST /jobs/:job`, over Railway's private
 * network with the bearer `JOBS_TOKEN`. Not a client route: no web code calls it.
 */
/** M18 (T7, D-170): `metrics-rollup` writes the count-only weekly rollups the platform metrics read (daily, the 00 UTC run). */
export const JOB_NAMES = ['ledger-reconcile', 'paystack-reconcile', 'paddle-reconcile', 'billing-sweep', 'terms-notice', 'metrics-rollup'] as const;
export type JobName = (typeof JOB_NAMES)[number];
export const jobNameSchema = z.enum(JOB_NAMES);

/**
 * One call of a job. `cursor` is the `nextCursor` the previous call answered (absent on the first call of a run);
 * opaque to the caller, which only passes it back. Deliberately not a uuid here: the API's company paging re-parses it as
 * one (`apps/api/src/jobs/jobs.controller.ts`, `companyCursor`), and a later job may page by something else.
 */
export const jobRunBodySchema = z.object({ cursor: z.string().max(200).optional() }).strict();
export type JobRunBody = z.infer<typeof jobRunBodySchema>;

/**
 * What one call answers. `processed`: the companies this call ran; `findings`: what it found wrong (for the reconcile
 * jobs, each mismatch, and each company it could not check); `nextCursor`: call again with it, or null when the run is
 * complete.
 */
export const jobRunResultSchema = z
  .object({
    job: jobNameSchema,
    processed: z.number().int().min(0),
    findings: z.number().int().min(0),
    nextCursor: z.string().nullable(),
  })
  .strict();
export type JobRunResult = z.infer<typeof jobRunResultSchema>;
