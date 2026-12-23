import { DAY_MS, GRACE_DAYS } from '@raseed/shared';
import type { PrismaClient } from '@prisma/client';
import { addUtcMonths, dryRun, executeDeletion, exportState, parseArgs, parseRegisterDate, reapplyDeletion, retentionVerdict, USAGE, writeBillingExport, type BillingExport, type RetentionSubscription } from './tenant-delete';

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
    for (const bad of ['2027-06-01', '2027-06-01T10:00:00+03:00', '2027-13-01T10:00:00.000Z', 'yesterday', '2027-02-30T10:00:00.000Z', '2026-02-29T10:00:00Z', '2027-04-31T00:00:00.5Z', '2027-06-01T24:00:00.000Z']) {
      expect(() => parseArgs([id, '--execute', '--reapply-register', bad])).toThrow(/ISO instant/);
    }
  });

  it('carry D3: an impossible day is refused (Date would roll it into the next month); real instants pass in every fraction width', () => {
    expect(new Date('2027-02-30T10:00:00.000Z').toISOString()).toBe('2027-03-02T10:00:00.000Z'); // why the regex alone is not enough
    expect(() => parseRegisterDate('2027-02-30T10:00:00.000Z')).toThrow(/ISO instant/);
    for (const [raw, iso] of [
      ['2027-06-01T10:00:00.000Z', '2027-06-01T10:00:00.000Z'],
      ['2027-06-01T10:00:00Z', '2027-06-01T10:00:00.000Z'],
      ['2027-06-01T10:00:00.5Z', '2027-06-01T10:00:00.500Z'],
      ['2027-06-01T10:00:00.25Z', '2027-06-01T10:00:00.250Z'],
      ['2028-02-29T23:59:59.999Z', '2028-02-29T23:59:59.999Z'],
    ]) {
      expect(parseRegisterDate(raw!).toISOString()).toBe(iso);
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

/**
 * A stand-in for the owner client: `$transaction` runs the callback on a fake transaction that answers the queries
 * tenant-delete.ts makes, by their SQL text. `deleted` is what `DELETE FROM companies` reports; `survivors` the rows
 * the second count finds per table. `inserts` counts the COMPANY_DELETED audit inserts.
 */
function stubOwner(companyId: string, opts: { deleted?: number; survivors?: Record<string, number>; cancelledAt?: Date; card?: string } = {}) {
  const state = { deletedRan: false, inserts: 0 };
  const sqlOf = (strings: TemplateStringsArray | string) => (typeof strings === 'string' ? strings : strings.join('?'));
  const tx = {
    $executeRaw: jest.fn(async (strings: TemplateStringsArray) => {
      if (/DELETE FROM companies/.test(sqlOf(strings))) {
        state.deletedRan = true;
        return opts.deleted ?? 1;
      }
      return 0; // set_config, SET TRANSACTION
    }),
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const sql = sqlOf(strings);
      if (/INSERT INTO platform_audit_logs/.test(sql)) {
        state.inserts += 1;
        return [{ at: new Date('2027-06-01T10:00:00.000Z') }];
      }
      if (/current_user/.test(sql)) return [{ role: 'raseed_owner' }];
      if (/FROM companies/.test(sql)) return [{ id: companyId }];
      throw new Error(`unexpected query: ${sql}`);
    }),
    $queryRawUnsafe: jest.fn(async (sql: string) => {
      const table = /FROM "([^"]+)"/.exec(sql)![1]!;
      return [{ n: state.deletedRan ? (opts.survivors?.[table] ?? 0) : 2 }];
    }),
    subscription: { findFirst: jest.fn(async () => (opts.cancelledAt ? { status: 'CANCELLED', trialEndsAt: null, periodEndsAt: null, graceEndsAt: null, cancelledAt: opts.cancelledAt, cancelsAt: null, exportUsed: true, exportRequestedAt: null } : null)) },
    providerSubscription: { findFirst: jest.fn(async () => (opts.card ? { subscriptionId: opts.card } : null)) },
  };
  const owner = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  return { owner, state };
}

describe('carry D2: the defensive checks of the deletion, without a database', () => {
  const companyId = '0b0e1d7e-2222-4222-8222-222222222222';
  const now = at('2027-06-02T00:00:00.000Z');
  const deletedAt = at('2027-06-01T00:00:00.000Z');

  it('positive control: the stub reaches the audit insert when the delete matches 1 row and nothing survives', async () => {
    const { owner, state } = stubOwner(companyId);
    await expect(reapplyDeletion(owner, companyId, deletedAt, now, [])).resolves.toMatchObject({ companyId });
    expect(state.inserts).toBe(1);
  });

  it.each([0, 2])('a delete that matches %i rows is refused and the audit row is never written', async (deleted) => {
    const { owner, state } = stubOwner(companyId, { deleted });
    await expect(reapplyDeletion(owner, companyId, deletedAt, now, [])).rejects.toThrow(`refusing: the delete matched ${deleted} rows, not 1; nothing was changed`);
    expect(state.inserts).toBe(0);
  });

  it('rows that survive the cascade are refused, named with their counts, and the audit row is never written', async () => {
    const { owner, state } = stubOwner(companyId, { survivors: { movements: 3 } });
    await expect(reapplyDeletion(owner, companyId, deletedAt, now, [])).rejects.toThrow('refusing: rows survived the cascade (movements 3); nothing was changed');
    expect(state.inserts).toBe(0);
  });
});

describe('a card subscription at the payment provider (M31, D-203)', () => {
  const companyId = '0b0e1d7e-5555-4555-8555-555555555555';
  const flags = { billingSaved: true, exportOffered: true };
  const cancelledAt = at('2026-01-01T00:00:00.000Z');

  it('blocks the deletion while it can still charge a card, and not once it has ended', async () => {
    const live = stubOwner(companyId, { cancelledAt, card: 'sub_1' });
    await expect(executeDeletion(live.owner, companyId, flags, at('2027-06-02T00:00:00.000Z'), [])).rejects.toThrow('still has a card subscription (sub_1)');
    expect(live.state.deletedRan).toBe(false);
    const ended = stubOwner(companyId, { cancelledAt });
    await expect(executeDeletion(ended.owner, companyId, flags, at('2027-06-02T00:00:00.000Z'), [])).resolves.toMatchObject({ companyId });
  });
});

describe('carry D1: the skip list matches whatever the case', () => {
  const lower = '0b0e1d7e-3333-4333-8333-333333333333';
  const upper = lower.toUpperCase();
  const now = at('2027-06-02T00:00:00.000Z');
  const flags = { billingSaved: true, exportOffered: true };

  it.each([
    ['an upper-case skip entry', lower, [upper]],
    ['an upper-case company id', upper, [lower]],
  ] as const)('%s: execute and re-apply refuse, the dry run marks it skipped', async (_label, companyId, skip) => {
    const { owner, state } = stubOwner(lower);
    await expect(executeDeletion(owner, companyId, flags, now, skip)).rejects.toThrow('is in JOBS_SKIP_COMPANY_IDS');
    await expect(reapplyDeletion(owner, companyId, at('2027-06-01T00:00:00.000Z'), now, skip)).rejects.toThrow('is in JOBS_SKIP_COMPANY_IDS');
    expect(state.deletedRan).toBe(false);
    expect((await dryRun(owner, companyId, now, skip)).skip).toBe(true);
    // Control: a different id is not skipped.
    expect((await dryRun(owner, companyId, now, ['0b0e1d7e-4444-4444-8444-444444444444'])).skip).toBe(false);
  });
});

describe('writeBillingExport (M19 T5, ruling M19-f, D-181)', () => {
  const company = '11111111-1111-4111-8111-111111111111';
  const data: BillingExport = {
    format: 'raseed-billing-export/1',
    exportedAt: '2026-12-18T10:00:00.000Z',
    company: { id: company, name: 'Acme Ltd' },
    invoices: [{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }],
    payments: [{ id: 'p1' }, { id: 'p2' }],
    refunds: [{ id: 'r1' }],
    providerSubscriptions: [{ id: 's1' }],
    providerTransactions: [{ id: 't1' }, { id: 't2' }],
    providerAdjustments: [],
  };

  it('writes BILLING_EXPORT_SERVED (counts only) before the JSON, then the JSON once', async () => {
    const events: string[] = [];
    const entries: unknown[] = [];
    const directory = {
      recordPlatformAuditStrict: async (entry: unknown) => {
        events.push('audit');
        entries.push(entry);
      },
    };
    const out: string[] = [];
    await writeBillingExport(data, company, {
      directory,
      out: (s) => {
        events.push('out');
        out.push(s);
      },
    });
    expect(events).toEqual(['audit', 'out']);
    expect(entries).toEqual([
      { platformAdminId: null, action: 'BILLING_EXPORT_SERVED', companyId: company, details: { via: 'cli', invoices: 3, payments: 2, refunds: 1, providerSubscriptions: 1, providerTransactions: 2, providerAdjustments: 0 } },
    ]);
    expect(JSON.stringify(entries)).not.toContain('Acme');
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0]!)).toEqual(data);
  });

  it('Review Focus 5: a failed audit write rejects and nothing reaches stdout', async () => {
    const out = jest.fn();
    const directory = { recordPlatformAuditStrict: async () => Promise.reject(new Error('platform db down')) };
    const failed = writeBillingExport(data, company, { directory, out });
    // A plain Error whose first line is the operator's message (main prints a plain Error's message, never only a trace).
    await expect(failed).rejects.toThrow(/^nothing was exported: the audit row could not be written\n/);
    await expect(failed).rejects.toHaveProperty('constructor', Error);
    expect(out).not.toHaveBeenCalled();
  });
});
