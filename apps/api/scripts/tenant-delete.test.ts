import { DAY_MS, GRACE_DAYS } from '@raseed/shared';
import { addUtcMonths, exportState, parseArgs, retentionVerdict, USAGE, type RetentionSubscription } from './tenant-delete';

/** M16 Task 3 (O1, M16-f): the retention verdict and the argument parser, without a database. */
const at = (iso: string) => new Date(iso);
const sub = (over: Partial<RetentionSubscription>): RetentionSubscription => ({
  status: 'TRIALING',
  trialEndsAt: null,
  periodEndsAt: null,
  graceEndsAt: null,
  cancelledAt: null,
  cancelsAt: null,
  ...over,
});
const MS = 1;

describe('addUtcMonths', () => {
  it('adds calendar months in UTC and clamps the day', () => {
    expect(addUtcMonths(at('2026-01-31T10:00:00.000Z'), 1).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addUtcMonths(at('2024-02-29T00:00:00.000Z'), 12).toISOString()).toBe('2025-02-28T00:00:00.000Z');
    expect(addUtcMonths(at('2026-08-31T00:00:00.000Z'), 6).toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(addUtcMonths(at('2026-12-18T09:30:00.000Z'), 6).toISOString()).toBe('2027-06-18T09:30:00.000Z');
  });
});

describe('retentionVerdict (O1)', () => {
  it('CANCELLED with no period end: eligible exactly 12 months after cancelledAt, not 1 ms before', () => {
    const s = sub({ status: 'CANCELLED', cancelledAt: at('2025-03-10T12:00:00.000Z') });
    const from = at('2026-03-10T12:00:00.000Z');
    expect(retentionVerdict(s, new Date(from.getTime() - MS))).toMatchObject({ eligible: false, rule: 'cancelled' });
    expect(retentionVerdict(s, from)).toEqual({ eligible: true, rule: 'cancelled', since: s.cancelledAt, eligibleFrom: from });
  });

  it('CANCELLED mid-way through a prepaid year: the 12 months count from the end of the paid period', () => {
    // An annual subscriber cancels on day 1 (BillingService.cancel keeps periodEndsAt).
    const s = sub({ status: 'CANCELLED', cancelledAt: at('2025-01-02T00:00:00.000Z'), periodEndsAt: at('2026-01-01T00:00:00.000Z') });
    const from = at('2027-01-01T00:00:00.000Z');
    expect(retentionVerdict(s, at('2026-01-02T00:00:00.000Z'))).toMatchObject({ eligible: false, since: s.periodEndsAt });
    expect(retentionVerdict(s, new Date(from.getTime() - MS))).toMatchObject({ eligible: false, rule: 'cancelled' });
    expect(retentionVerdict(s, from)).toEqual({ eligible: true, rule: 'cancelled', since: s.periodEndsAt, eligibleFrom: from });
  });

  it('CANCELLED after an early renewal: the period end about two years out is the start', () => {
    const s = sub({ status: 'CANCELLED', cancelledAt: at('2025-01-10T00:00:00.000Z'), periodEndsAt: at('2027-01-01T00:00:00.000Z') });
    // 12 months after cancelledAt (the old rule) is still inside the prepaid period: refused.
    expect(retentionVerdict(s, at('2026-01-10T00:00:00.000Z'))).toMatchObject({ eligible: false });
    expect(retentionVerdict(s, at('2027-12-31T23:59:59.999Z'))).toMatchObject({ eligible: false });
    expect(retentionVerdict(s, at('2028-01-01T00:00:00.000Z'))).toMatchObject({ eligible: true, since: s.periodEndsAt });
  });

  it('M17 (O1): a scheduled cancel that lapsed, still stored ACTIVE, is CANCELLED and counts from cancelsAt', () => {
    // Cancelled on day 1 of a paid month: cancelledAt is the click, cancelsAt (= periodEndsAt) the end of paid access.
    const cancelsAt = at('2026-02-01T00:00:00.000Z');
    const s = sub({ status: 'ACTIVE', cancelledAt: at('2026-01-02T00:00:00.000Z'), periodEndsAt: cancelsAt, cancelsAt });
    const from = at('2027-02-01T00:00:00.000Z');
    // Not GRACE or the 90-day formerly-paying rule: the cancelled rule, from cancelsAt.
    expect(retentionVerdict(s, at('2026-02-03T00:00:00.000Z'))).toMatchObject({ eligible: false, rule: 'cancelled', since: cancelsAt });
    expect(retentionVerdict(s, new Date(from.getTime() - MS))).toMatchObject({ eligible: false, rule: 'cancelled' });
    expect(retentionVerdict(s, from)).toEqual({ eligible: true, rule: 'cancelled', since: cancelsAt, eligibleFrom: from });
    // Before cancelsAt the company is still ACTIVE: refused.
    expect(retentionVerdict(s, at('2026-01-31T23:59:59.999Z'))).toMatchObject({ eligible: false, reason: expect.stringMatching(/ACTIVE/) });
  });

  it('CANCELLED without cancelledAt fails closed', () => {
    expect(retentionVerdict(sub({ status: 'CANCELLED' }), at('2030-01-01T00:00:00.000Z'))).toMatchObject({ eligible: false, reason: expect.stringMatching(/cancelledAt/) });
  });

  it('never paid: 6 months after trialEndsAt, also while the row is still stored as TRIALING', () => {
    const trialEndsAt = at('2026-12-25T09:30:00.000Z');
    const from = at('2027-06-25T09:30:00.000Z');
    for (const status of ['TRIALING', 'READ_ONLY'] as const) {
      const s = sub({ status, trialEndsAt });
      expect(retentionVerdict(s, new Date(from.getTime() - MS))).toMatchObject({ eligible: false, rule: 'never-paid-trial' });
      expect(retentionVerdict(s, from)).toEqual({ eligible: true, rule: 'never-paid-trial', since: trialEndsAt, eligibleFrom: from });
    }
  });

  it('a trial still running is refused', () => {
    expect(retentionVerdict(sub({ trialEndsAt: at('2027-01-01T00:00:00.000Z') }), at('2026-12-30T00:00:00.000Z'))).toMatchObject({
      eligible: false,
      reason: expect.stringMatching(/status is TRIALING/),
    });
  });

  it('formerly paying: the read-only start is the period end plus grace; eligible 90 days + 12 months later', () => {
    const periodEndsAt = at('2025-01-10T00:00:00.000Z');
    const since = new Date(periodEndsAt.getTime() + GRACE_DAYS * DAY_MS); // 2025-01-15
    const from = addUtcMonths(new Date(since.getTime() + 90 * DAY_MS), 12); // 2025-04-15 + 12 months
    expect(from.toISOString()).toBe('2026-04-15T00:00:00.000Z');
    // Stored ACTIVE (never written through) and stored READ_ONLY resolve the same way.
    for (const status of ['ACTIVE', 'READ_ONLY'] as const) {
      const s = sub({ status, trialEndsAt: at('2024-12-01T00:00:00.000Z'), periodEndsAt });
      expect(retentionVerdict(s, new Date(from.getTime() - MS))).toMatchObject({ eligible: false, rule: 'formerly-paying-read-only', since });
      expect(retentionVerdict(s, from)).toEqual({ eligible: true, rule: 'formerly-paying-read-only', since, eligibleFrom: from });
    }
  });

  it('ACTIVE, GRACE and an unpaid subscription are refused', () => {
    const now = at('2027-01-01T00:00:00.000Z');
    expect(retentionVerdict(sub({ status: 'ACTIVE', periodEndsAt: at('2027-02-01T00:00:00.000Z') }), now)).toMatchObject({ eligible: false, reason: expect.stringMatching(/ACTIVE/) });
    expect(retentionVerdict(sub({ status: 'ACTIVE', periodEndsAt: at('2026-12-30T00:00:00.000Z') }), now)).toMatchObject({ eligible: false, reason: expect.stringMatching(/GRACE/) });
    expect(retentionVerdict(null, now)).toMatchObject({ eligible: false, reason: expect.stringMatching(/no subscription/) });
    // A stored ACTIVE or GRACE row without a period end is a data fault, never the 6-month never-paid rule.
    for (const status of ['ACTIVE', 'GRACE'] as const) {
      expect(retentionVerdict(sub({ status, trialEndsAt: at('2020-01-01T00:00:00.000Z') }), now)).toMatchObject({
        eligible: false,
        reason: expect.stringMatching(new RegExp(`stored status ${status} without a periodEndsAt`)),
      });
    }
    // READ_ONLY with neither date: never eligible.
    expect(retentionVerdict(sub({ status: 'READ_ONLY' }), now)).toMatchObject({ eligible: false, reason: expect.stringMatching(/trialEndsAt/) });
  });
});

describe('M17-f (Review Focus 5): a read-only export does not move the retention clock', () => {
  const asked = at('2026-09-01T00:00:00.000Z');
  const rows: [string, RetentionSubscription][] = [
    ['a lapsed paid company', sub({ status: 'ACTIVE', periodEndsAt: at('2026-06-01T00:00:00.000Z') })],
    ['a lapsed never-paid trial', sub({ status: 'TRIALING', trialEndsAt: at('2026-06-01T00:00:00.000Z') })],
  ];
  const now = at('2026-10-01T00:00:00.000Z');

  it.each(rows)('%s: the verdict is the same before and after the export is requested and served', (_label, s) => {
    const before = retentionVerdict(s, now);
    // Positive control: the company is READ_ONLY on these dates, so the READ_ONLY rules are what is being pinned.
    expect(before).toMatchObject({ eligible: false });
    expect(before).toHaveProperty('since');
    for (const state of [
      { exportRequestedAt: asked, exportUsed: false },
      { exportRequestedAt: asked, exportUsed: true },
    ]) {
      expect(retentionVerdict({ ...s, ...state } as RetentionSubscription, now)).toEqual(before);
      // And at the day it becomes eligible.
      const from = (before as { eligibleFrom: Date }).eligibleFrom;
      expect(retentionVerdict({ ...s, ...state } as RetentionSubscription, from)).toEqual(retentionVerdict(s, from));
    }
  });
});

describe('exportState', () => {
  it('a request not yet served is its own state', () => {
    expect(exportState({ exportUsed: true, exportRequestedAt: at('2026-01-01T00:00:00.000Z') })).toBe('used');
    expect(exportState({ exportUsed: false, exportRequestedAt: at('2026-01-01T00:00:00.000Z') })).toBe('requested, not served');
    expect(exportState({ exportUsed: false, exportRequestedAt: null })).toBe('not used');
    expect(exportState(null)).toBe('not used');
  });
});

describe('parseArgs', () => {
  const id = '0B0E1D7E-1111-4111-8111-111111111111';
  it('parses each command and lowercases the id', () => {
    expect(parseArgs(['list'])).toEqual({ kind: 'list' });
    expect(parseArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseArgs(['billing-export', id])).toEqual({ kind: 'billing-export', companyId: id.toLowerCase() });
    expect(parseArgs([id])).toEqual({ kind: 'dry-run', companyId: id.toLowerCase() });
    expect(parseArgs([id, '--export-offered'])).toEqual({ kind: 'dry-run', companyId: id.toLowerCase() });
    expect(parseArgs([id, '--execute', '--billing-saved', '--export-offered'])).toEqual({
      kind: 'execute',
      companyId: id.toLowerCase(),
      flags: { exportOffered: true, billingSaved: true },
    });
    expect(parseArgs([id, '--execute'])).toEqual({ kind: 'execute', companyId: id.toLowerCase(), flags: { exportOffered: false, billingSaved: false } });
  });

  it('--reapply-register takes the register line\'s ISO instant, with --execute and nothing else', () => {
    const when = '2027-06-01T10:00:00.000Z';
    for (const argv of [[id, '--execute', '--reapply-register', when], [id, `--reapply-register=${when}`, '--execute']]) {
      expect(parseArgs(argv)).toEqual({ kind: 'reapply', companyId: id.toLowerCase(), originalDeletedAt: new Date(when) });
    }
    expect(() => parseArgs([id, '--reapply-register', when])).toThrow(USAGE);
    expect(() => parseArgs([id, '--execute', '--billing-saved', '--reapply-register', when])).toThrow(USAGE);
    expect(() => parseArgs([id, '--execute', '--reapply-register'])).toThrow(USAGE);
    for (const bad of ['2027-06-01', '2027-06-01T10:00:00+03:00', '2027-13-01T10:00:00.000Z', 'yesterday']) {
      expect(() => parseArgs([id, '--execute', '--reapply-register', bad])).toThrow(/ISO instant/);
    }
  });

  it('refuses anything else with the usage, which states the counsel hold', () => {
    for (const argv of [[], ['list', 'x'], ['billing-export'], ['--execute'], [id, '--force'], ['not-a-uuid']]) {
      expect(() => parseArgs(argv)).toThrow();
    }
    expect(() => parseArgs([id, '--force'])).toThrow(USAGE);
    expect(USAGE).toMatch(/NO PRODUCTION --execute until counsel answers/);
  });
});
