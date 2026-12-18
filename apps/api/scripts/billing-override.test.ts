import { DAY_MS } from '@raseed/shared';
import { checkReason, finish, parseArgs, parseInstant, planOverride, toOverrideArgs, type OverrideResult, type OverrideRow } from './billing-override';

/** M19 T4 (M19-e): the override's pure rules and its command line. One row per refusal. */
const NOW = new Date('2027-03-01T08:00:00.000Z');
const at = (days: number) => new Date(NOW.getTime() + days * DAY_MS);

const trialing = (trialEndsAt: Date | null = at(3)): OverrideRow => ({
  status: 'TRIALING', planId: 'BASIC', trialEndsAt, periodEndsAt: null, graceEndsAt: null, cancelsAt: null,
});
const active = (over: Partial<OverrideRow> = {}): OverrideRow => ({
  status: 'ACTIVE', planId: 'PROFESSIONAL', trialEndsAt: null, periodEndsAt: at(20), graceEndsAt: null, cancelsAt: null, ...over,
});

describe('planOverride (M19-e)', () => {
  it.each<[string, OverrideRow, Parameters<typeof planOverride>[1], string]>([
    ['stored CANCELLED', active({ status: 'CANCELLED' }), [{ kind: 'period', until: at(30) }], 'CANCELLED'],
    ['a scheduled cancel past its date (resolves CANCELLED)', active({ periodEndsAt: at(-1), cancelsAt: at(-1) }), [{ kind: 'period', until: at(30) }], 'CANCELLED'],
    ['a cancel exactly at now (cancelsAt <= now)', active({ periodEndsAt: NOW, cancelsAt: NOW }), [{ kind: 'plan', planId: 'BASIC' }], 'CANCELLED'],
    ['a trial on a company that paid', active(), [{ kind: 'trialDays', days: 7 }], 'TRIAL_ON_PAID'],
    ['a period end on a company that never paid', trialing(), [{ kind: 'period', until: at(30) }], 'PERIOD_ON_TRIAL'],
    ['a trial end at now', trialing(), [{ kind: 'trial', until: NOW }], 'DATE_NOT_FUTURE'],
    ['a trial end past 90 days', trialing(), [{ kind: 'trial', until: new Date(at(90).getTime() + 1) }], 'DATE_TOO_FAR'],
    ['trial days that land past 90 days', trialing(at(80)), [{ kind: 'trialDays', days: 11 }], 'DATE_TOO_FAR'],
    ['a period end in the past', active(), [{ kind: 'period', until: at(-1) }], 'DATE_NOT_FUTURE'],
    ['a period end past 400 days', active(), [{ kind: 'period', until: new Date(at(400).getTime() + 1) }], 'DATE_TOO_FAR'],
    ['a period end before the current one', active(), [{ kind: 'period', until: at(19) }], 'PERIOD_SHORTENS'],
    ['the plan the company is on', active(), [{ kind: 'plan', planId: 'PROFESSIONAL' }], 'PLAN_UNCHANGED'],
    ['a trial combined with a period', trialing(), [{ kind: 'trialDays', days: 3 }, { kind: 'period', until: at(30) }], 'PERIOD_ON_TRIAL'],
  ])('refuses %s', (_name, row, ops, reason) => {
    expect(planOverride(row, ops, NOW)).toEqual({ kind: 'refuse', reason });
  });

  it('the edges are inside: a trial end at exactly 90 days, a period end at exactly 400 days or equal to the current end', () => {
    expect(planOverride(trialing(), [{ kind: 'trial', until: at(90) }], NOW)).toMatchObject({ kind: 'ok' });
    expect(planOverride(active(), [{ kind: 'period', until: at(400) }], NOW)).toMatchObject({ kind: 'ok' });
    expect(planOverride(active(), [{ kind: 'period', until: at(20) }], NOW)).toMatchObject({ kind: 'ok' });
  });

  it('--allow-shorten lets a period end fall before the current one, still after now', () => {
    expect(planOverride(active(), [{ kind: 'period', until: at(19) }], NOW, { allowShorten: true })).toEqual({
      kind: 'ok', set: { status: 'ACTIVE', periodEndsAt: at(19), graceEndsAt: null },
    });
    expect(planOverride(active(), [{ kind: 'period', until: at(-1) }], NOW, { allowShorten: true })).toEqual({ kind: 'refuse', reason: 'DATE_NOT_FUTURE' });
  });

  it('fix round 1 (M1): with --allow-shorten an end at or before periodStartsAt is refused; one after it passes', () => {
    const prepaid = active({ periodStartsAt: at(10), periodEndsAt: at(40) });
    expect(planOverride(prepaid, [{ kind: 'period', until: at(10) }], NOW, { allowShorten: true })).toEqual({ kind: 'refuse', reason: 'PERIOD_BEFORE_START' });
    expect(planOverride(prepaid, [{ kind: 'period', until: at(5) }], NOW, { allowShorten: true })).toEqual({ kind: 'refuse', reason: 'PERIOD_BEFORE_START' });
    expect(planOverride(prepaid, [{ kind: 'period', until: at(11) }], NOW, { allowShorten: true })).toMatchObject({ kind: 'ok', set: { periodEndsAt: at(11) } });
  });

  it('fix round 1 (I1): a revival from READ_ONLY resets the export flags; a plan op alone, or a live trial, does not', () => {
    const lapsedTrial: OverrideRow = { ...trialing(at(-5)), status: 'READ_ONLY' };
    expect(planOverride(lapsedTrial, [{ kind: 'trialDays', days: 7 }], NOW)).toMatchObject({ kind: 'ok', set: { exportRequestedAt: null, exportUsed: false } });
    // Stored TRIALING whose end has passed resolves READ_ONLY: reset too.
    expect(planOverride(trialing(at(-1)), [{ kind: 'trialDays', days: 7 }], NOW)).toMatchObject({ kind: 'ok', set: { exportUsed: false } });
    const lapsedPaid = active({ status: 'READ_ONLY', periodEndsAt: at(-30), graceEndsAt: at(-25) });
    expect(planOverride(lapsedPaid, [{ kind: 'period', until: at(10) }], NOW)).toMatchObject({ kind: 'ok', set: { exportRequestedAt: null, exportUsed: false } });
    const planOnly = planOverride(lapsedPaid, [{ kind: 'plan', planId: 'BASIC' }], NOW);
    expect(planOnly.kind === 'ok' && 'exportUsed' in planOnly.set).toBe(false);
    const live = planOverride(trialing(at(3)), [{ kind: 'trialDays', days: 7 }], NOW);
    expect(live.kind === 'ok' && 'exportUsed' in live.set).toBe(false);
    const grace = planOverride(active({ status: 'GRACE', periodEndsAt: at(-1), graceEndsAt: at(4) }), [{ kind: 'period', until: at(30) }], NOW);
    expect(grace.kind === 'ok' && 'exportUsed' in grace.set).toBe(false);
  });

  it('trialDays adds to the trial end when it is ahead, and to now when it has passed (a lapsed trial revives)', () => {
    expect(planOverride(trialing(at(3)), [{ kind: 'trialDays', days: 7 }], NOW)).toEqual({
      kind: 'ok', set: { status: 'TRIALING', trialEndsAt: at(10), graceEndsAt: null },
    });
    const lapsed: OverrideRow = { ...trialing(at(-5)), status: 'READ_ONLY' };
    expect(planOverride(lapsed, [{ kind: 'trialDays', days: 7 }], NOW)).toEqual({
      kind: 'ok', set: { status: 'TRIALING', trialEndsAt: at(7), graceEndsAt: null, exportRequestedAt: null, exportUsed: false },
    });
  });

  it('a period with a scheduled cancel moves cancelsAt to the new end; without one cancelsAt is not set', () => {
    expect(planOverride(active({ cancelsAt: at(20) }), [{ kind: 'period', until: at(50) }], NOW)).toEqual({
      kind: 'ok', set: { status: 'ACTIVE', periodEndsAt: at(50), graceEndsAt: null, cancelsAt: at(50) },
    });
    const plain = planOverride(active(), [{ kind: 'period', until: at(50) }], NOW);
    expect(plain).toEqual({ kind: 'ok', set: { status: 'ACTIVE', periodEndsAt: at(50), graceEndsAt: null } });
    expect(plain.kind === 'ok' && 'cancelsAt' in plain.set).toBe(false);
  });

  it('a lapsed paid company (READ_ONLY after grace) gets ACTIVE with no grace', () => {
    const lapsed = active({ status: 'READ_ONLY', periodEndsAt: at(-30), graceEndsAt: at(-25) });
    expect(planOverride(lapsed, [{ kind: 'period', until: at(10) }], NOW)).toEqual({
      kind: 'ok', set: { status: 'ACTIVE', periodEndsAt: at(10), graceEndsAt: null, exportRequestedAt: null, exportUsed: false },
    });
  });

  it('a plan combines with a period, and with a trial on a never-paid row', () => {
    expect(planOverride(active(), [{ kind: 'plan', planId: 'ENTERPRISE' }, { kind: 'period', until: at(40) }], NOW)).toEqual({
      kind: 'ok', set: { planId: 'ENTERPRISE', status: 'ACTIVE', periodEndsAt: at(40), graceEndsAt: null },
    });
    expect(planOverride(trialing(), [{ kind: 'trialDays', days: 5 }, { kind: 'plan', planId: 'ENTERPRISE' }], NOW)).toEqual({
      kind: 'ok', set: { status: 'TRIALING', trialEndsAt: at(8), graceEndsAt: null, planId: 'ENTERPRISE' },
    });
  });

  it('throws on no op, a repeated op kind, or trial days outside 1..30', () => {
    expect(() => planOverride(trialing(), [], NOW)).toThrow('invalid input');
    expect(() => planOverride(trialing(), [{ kind: 'trial', until: at(5) }, { kind: 'trialDays', days: 2 }], NOW)).toThrow('one trial');
    expect(() => planOverride(trialing(), [{ kind: 'trialDays', days: 31 }], NOW)).toThrow('1 to 30');
    expect(() => planOverride(trialing(), [{ kind: 'trialDays', days: 0 }], NOW)).toThrow('1 to 30');
  });
});

describe('checkReason and parseInstant', () => {
  it('a reason is trimmed and 10 to 300 characters', () => {
    expect(checkReason('  pilot extension agreed  ')).toBe('pilot extension agreed');
    expect(() => checkReason('too short')).toThrow('REASON_INVALID');
    expect(() => checkReason('x'.repeat(301))).toThrow('REASON_INVALID');
    expect(checkReason('x'.repeat(300))).toHaveLength(300);
  });

  it('only a UTC ISO instant, with or without milliseconds', () => {
    expect(parseInstant('--trial-ends', '2027-01-31T21:00:00Z')).toEqual(new Date('2027-01-31T21:00:00.000Z'));
    expect(parseInstant('--trial-ends', '2027-01-31T21:00:00.250Z')).toEqual(new Date('2027-01-31T21:00:00.250Z'));
    for (const bad of ['2027-01-31', '2027-01-31T21:00:00+03:00', '2027-02-30T00:00:00Z', '2027-01-31T21:00Z', 'tomorrow']) {
      expect(() => parseInstant('--trial-ends', bad)).toThrow('--trial-ends needs a UTC ISO instant');
    }
  });
});

describe('parseArgs and toOverrideArgs', () => {
  const COMPANY = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const REASON = ['--reason', 'pilot extension agreed'];

  it('refuses --trial-ends with --period-ends, a missing --reason, and an unknown flag', () => {
    expect(() => parseArgs(['--company', COMPANY, '--trial-ends', '2027-03-05T21:00:00Z', '--period-ends', '2027-04-05T21:00:00Z', ...REASON])).toThrow('never combine');
    expect(() => parseArgs(['--company', COMPANY, '--trial-days', '7'])).toThrow('usage');
    expect(() => parseArgs(['--company', COMPANY, '--trial-days', '7', ...REASON, '--extend', '3'])).toThrow('unknown argument --extend');
  });

  it('refuses both trial flags, a repeated flag, no op, and --allow-shorten without --period-ends', () => {
    expect(() => parseArgs(['--company', COMPANY, '--trial-days', '7', '--trial-ends', '2027-03-05T21:00:00Z', ...REASON])).toThrow('not both');
    expect(() => parseArgs(['--company', COMPANY, '--plan', 'BASIC', '--plan', 'ENTERPRISE', ...REASON])).toThrow('given twice');
    expect(() => parseArgs(['--company', COMPANY, ...REASON])).toThrow('usage');
    expect(() => parseArgs(['--company', COMPANY, '--plan', 'BASIC', '--allow-shorten', ...REASON])).toThrow('--allow-shorten goes with --period-ends');
  });

  it('builds the ops in order, the operator from --by or the OS user, and checks each value', () => {
    const args = toOverrideArgs(parseArgs(['--company', COMPANY, '--plan', 'ENTERPRISE', '--period-ends=2027-04-05T21:00:00Z', '--allow-shorten', ...REASON, '--execute']), 'osuser');
    expect(args).toEqual({
      company: COMPANY,
      ops: [{ kind: 'plan', planId: 'ENTERPRISE' }, { kind: 'period', until: new Date('2027-04-05T21:00:00.000Z') }],
      reason: 'pilot extension agreed',
      execute: true,
      by: 'osuser',
      allowShorten: true,
    });
    expect(toOverrideArgs(parseArgs(['--company', COMPANY, '--trial-days', '7', ...REASON, '--by', 'saif']), 'osuser')).toMatchObject({ ops: [{ kind: 'trialDays', days: 7 }], by: 'saif', execute: false });
    expect(() => toOverrideArgs(parseArgs(['--company', COMPANY, '--trial-days', '31', ...REASON]), 'o')).toThrow('1 to 30');
    expect(() => toOverrideArgs(parseArgs(['--company', COMPANY, '--trial-days', '7x', ...REASON]), 'o')).toThrow('1 to 30');
    expect(() => toOverrideArgs(parseArgs(['--company', COMPANY, '--plan', 'GOLD', ...REASON]), 'o')).toThrow('--plan must be one of');
    expect(() => toOverrideArgs(parseArgs(['--company', COMPANY, '--plan', 'BASIC', '--reason', 'short']), 'o')).toThrow('REASON_INVALID');
  });
});

describe('finish (M19-f)', () => {
  const row = trialing(at(-1));
  const result = (over: Partial<OverrideResult>): OverrideResult => ({
    executed: true, companyId: 'c', companyName: 'Co', timezone: 'Africa/Nairobi', before: { ...row, status: 'READ_ONLY' },
    after: { ...row, status: 'TRIALING', trialEndsAt: at(7) }, openInvoices: 0, voidsInvoices: false, resetsExport: true, voidedInvoices: 0, platformAudit: 'written',
    platformDetails: { via: 'cli', by: 'saif', reason: 'pilot extension agreed', ops: [{ kind: 'trialDays', days: 7 }], voidedInvoices: 0 }, ...over,
  });

  it('a committed override without its platform row is an error; with it, none; a dry run, none', () => {
    const failed = finish(result({ platformAudit: 'failed' }), NOW).error;
    expect(failed).toContain('committed; platform audit row not written');
    // Fix round 1 (M2): the details the runbook's fallback row needs.
    expect(failed).toContain('"by":"saif","reason":"pilot extension agreed","ops":[{"kind":"trialDays","days":7}],"voidedInvoices":0');
    expect(finish(result({ platformAudit: 'written' }), NOW).error).toBeNull();
    const dry = finish(result({ executed: false, platformAudit: 'not-run' }), NOW);
    expect(dry.error).toBeNull();
    expect(dry.out).toContain('DRY RUN');
  });

  it('the dry run shows each changed instant with its local time in the company zone', () => {
    const { out } = finish(result({ executed: false, platformAudit: 'not-run' }), NOW);
    expect(out).toContain('Now: READ_ONLY on BASIC. After: TRIALING on BASIC.');
    expect(out).toContain(`trialEndsAt: ${at(-1).toISOString()} (28/02/2027, 11:00 Africa/Nairobi) -> ${at(7).toISOString()} (08/03/2027, 11:00 Africa/Nairobi)`);
    expect(out).toContain('a trial op voids nothing');
    expect(out).toContain('Export: the one-export-per-lapse flags are reset');
  });
});
