import { describe, expect, it } from 'vitest';
import { JOB_NAMES, jobNameSchema, jobRunBodySchema, jobRunResultSchema } from './jobs';

describe('job route schemas (M15, D-122)', () => {
  it('names the five jobs', () => {
    expect([...JOB_NAMES]).toEqual(['ledger-reconcile', 'paystack-reconcile', 'paddle-reconcile', 'billing-sweep', 'terms-notice', 'metrics-rollup']);
    expect(jobNameSchema.safeParse('ledger-reconcile').success).toBe(true);
    expect(jobNameSchema.safeParse('drop-tables').success).toBe(false);
  });

  it('the body takes an optional cursor of at most 200 characters and nothing else', () => {
    expect(jobRunBodySchema.parse({})).toEqual({});
    expect(jobRunBodySchema.parse({ cursor: 'x'.repeat(200) })).toEqual({ cursor: 'x'.repeat(200) });
    expect(jobRunBodySchema.safeParse({ cursor: 'x'.repeat(201) }).success).toBe(false);
    expect(jobRunBodySchema.safeParse({ cursor: 5 }).success).toBe(false);
    expect(jobRunBodySchema.safeParse({ cursor: 'a', companyId: 'b' }).success).toBe(false);
  });

  it('the result is strict: job, processed, findings, nextCursor', () => {
    const ok = { job: 'ledger-reconcile', processed: 25, findings: 0, nextCursor: null };
    expect(jobRunResultSchema.parse(ok)).toEqual(ok);
    expect(jobRunResultSchema.safeParse({ ...ok, nextCursor: 'abc' }).success).toBe(true);
    expect(jobRunResultSchema.safeParse({ ...ok, processed: 1.5 }).success).toBe(false);
    expect(jobRunResultSchema.safeParse({ ...ok, findings: -1 }).success).toBe(false);
    expect(jobRunResultSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});
