import { describe, expect, it } from 'vitest';
import {
  LEGAL_VERSION_MAX,
  LEGAL_VERSIONS,
  TERMS_NOTICE_DAYS,
  legalStatus,
  legalStatusSchema,
  legalVersionProblems,
  termsAcceptanceSchema,
  termsEffectiveAt,
  type LegalSubscription,
  type LegalVersions,
} from './legal';
import { signupSchema } from './schemas/auth';
import { DAY_MS } from './subscription';

/** A valid sample: material, effective exactly 30 days after the notice. */
const sample = (over: Partial<LegalVersions> = {}): LegalVersions => ({
  terms: '2027-01-01',
  privacy: '2027-01-02',
  termsNoticeFrom: '2027-01-01T00:00:00.000Z',
  termsEffectiveFrom: '2027-01-31T00:00:00.000Z',
  material: true,
  ...over,
});

describe('LEGAL_VERSIONS (M16 final review M3)', () => {
  it('is null, or both versions are trimmed, non-empty and at most LEGAL_VERSION_MAX characters', () => {
    expect(legalVersionProblems(LEGAL_VERSIONS)).toEqual([]);
  });

  it('survives the signup schema unchanged, so the API compares equal strings', () => {
    if (LEGAL_VERSIONS === null) return;
    const parsed = signupSchema.shape.termsVersion.parse(LEGAL_VERSIONS.terms);
    expect(parsed).toBe(LEGAL_VERSIONS.terms);
    expect(signupSchema.shape.privacyVersion.parse(LEGAL_VERSIONS.privacy)).toBe(LEGAL_VERSIONS.privacy);
  });

  describe('the check itself, on sample values', () => {
    it('accepts trimmed versions of 1 to LEGAL_VERSION_MAX characters', () => {
      expect(legalVersionProblems(sample({ privacy: 'p'.repeat(LEGAL_VERSION_MAX) }))).toEqual([]);
      expect(legalVersionProblems(null)).toEqual([]);
    });

    it.each([
      ['a leading space', sample({ terms: ' 2027-01-01' }), 'terms: has surrounding whitespace'],
      ['a trailing newline', sample({ privacy: '2027-01-01\n' }), 'privacy: has surrounding whitespace'],
      ['an empty value', sample({ terms: '' }), 'terms: is empty'],
      ['one character over the cap', sample({ privacy: 'p'.repeat(LEGAL_VERSION_MAX + 1) }), `privacy: is longer than ${LEGAL_VERSION_MAX} characters`],
      ['a notice date that is not ISO 8601', sample({ termsNoticeFrom: '01/01/2027' }), 'termsNoticeFrom: is not an ISO 8601 date or instant'],
      ['an effective date that does not parse', sample({ termsEffectiveFrom: '2027-02-30T00:00:00Z-nope' }), 'termsEffectiveFrom: is not an ISO 8601 date or instant'],
      ['an effective date before the notice', sample({ material: false, termsEffectiveFrom: '2026-12-31T23:59:59.999Z' }), 'termsEffectiveFrom: is before termsNoticeFrom'],
    ])('refuses %s', (_name, versions, problem) => {
      expect(legalVersionProblems(versions)).toContain(problem);
    });
  });

  describe(`a material change gives ${TERMS_NOTICE_DAYS} days' notice (O2, D-147)`, () => {
    const notice = Date.parse('2027-01-01T00:00:00.000Z');
    const effective = (ms: number) => new Date(ms).toISOString();

    it('accepts an effective date exactly 30 days after the notice, and refuses one 1 ms earlier', () => {
      expect(legalVersionProblems(sample({ termsEffectiveFrom: effective(notice + 30 * DAY_MS) }))).toEqual([]);
      expect(legalVersionProblems(sample({ termsEffectiveFrom: effective(notice + 30 * DAY_MS - 1) }))).toEqual([
        `termsEffectiveFrom: is less than ${TERMS_NOTICE_DAYS} days after termsNoticeFrom for a material change`,
      ]);
    });

    it('does not hold a minor change to it (notice plus continued use)', () => {
      expect(legalVersionProblems(sample({ material: false, termsEffectiveFrom: effective(notice + DAY_MS) }))).toEqual([]);
    });

    it('reads a bare date as UTC midnight', () => {
      expect(legalVersionProblems(sample({ termsNoticeFrom: '2027-01-01', termsEffectiveFrom: '2027-01-31' }))).toEqual([]);
      expect(legalVersionProblems(sample({ termsNoticeFrom: '2027-01-01', termsEffectiveFrom: '2027-01-30' }))).toHaveLength(1);
    });
  });
});

describe('termsAcceptanceSchema (O2)', () => {
  const body = { termsVersion: '2027-01-01', privacyVersion: '2027-01-02', capacity: 'Director', authority: true };

  it('takes both versions, a capacity of 2 to 80 characters (trimmed) and authority: true', () => {
    expect(termsAcceptanceSchema.parse({ ...body, capacity: '  Owner  ' })).toEqual({ ...body, capacity: 'Owner' });
    expect(termsAcceptanceSchema.safeParse({ ...body, capacity: 'x'.repeat(80) }).success).toBe(true);
  });

  it.each([
    ['authority: false', { ...body, authority: false }],
    ['no authority', { ...body, authority: undefined }],
    ['a one-character capacity', { ...body, capacity: ' A ' }],
    ['an 81-character capacity', { ...body, capacity: 'x'.repeat(81) }],
    ['an over-long version', { ...body, termsVersion: 't'.repeat(LEGAL_VERSION_MAX + 1) }],
    ['an empty version', { ...body, privacyVersion: '' }],
  ])('refuses %s', (_name, input) => {
    expect(termsAcceptanceSchema.safeParse(input).success).toBe(false);
  });
});

describe('legalStatus (O2, M17-l, M17-r)', () => {
  const v = sample();
  const effectiveAt = Date.parse(v.termsEffectiveFrom);
  const at = (ms: number) => new Date(effectiveAt + ms);
  // Its paid period starts exactly at termsEffectiveFrom (a boundary there), so the date is termsEffectiveFrom.
  const monthly: LegalSubscription = { status: 'ACTIVE', interval: 'MONTHLY', trialEndsAt: null, periodEndsAt: at(30 * DAY_MS), graceEndsAt: null, cancelsAt: null, periodStartsAt: at(0), earlierPeriodStarts: [] };

  it('while nothing is published: nothing to accept, nothing due', () => {
    expect(legalStatus(null, false, monthly, at(DAY_MS), null)).toEqual({ current: null, accepted: false, noticeFrom: null, effectiveFrom: null, mustAccept: false, material: false });
  });

  it('an unaccepted material version: mustAccept flips at effectiveFrom, not 1 ms before', () => {
    expect(legalStatus(v, false, monthly, at(-1), null).mustAccept).toBe(false);
    expect(legalStatus(v, false, monthly, at(0), null)).toEqual({
      current: v,
      accepted: false,
      noticeFrom: '2027-01-01T00:00:00.000Z',
      effectiveFrom: '2027-01-31T00:00:00.000Z',
      mustAccept: true,
      material: true,
    });
  });

  it('each conjunct on its own keeps it false: accepted, minor, a scheduled cancel', () => {
    expect(legalStatus(v, true, monthly, at(0), null).mustAccept).toBe(false);
    expect(legalStatus({ ...v, material: false }, false, monthly, at(0), null).mustAccept).toBe(false);
    expect(legalStatus(v, false, { ...monthly, cancelsAt: monthly.periodEndsAt }, at(0), null).mustAccept).toBe(false);
  });

  it('a CANCELLED company is never asked, a scheduled cancel that took effect included; READ_ONLY still is (fix round 1)', () => {
    const tookEffect = { ...monthly, cancelsAt: at(-DAY_MS) };
    expect(legalStatus(v, false, tookEffect, at(0), null).mustAccept).toBe(false);
    expect(legalStatus(v, false, { ...monthly, status: 'CANCELLED' }, at(0), null).mustAccept).toBe(false);
    expect(legalStatus(v, false, { ...monthly, status: 'READ_ONLY', periodEndsAt: null }, at(0), null).mustAccept).toBe(true);
  });

  it('a company with no subscription row still follows the effective date', () => {
    expect(legalStatus(v, false, null, at(0), null).mustAccept).toBe(true);
  });

  it('answers the strict wire schema', () => {
    expect(legalStatusSchema.parse(legalStatus(v, false, monthly, at(0), null))).toBeTruthy();
    expect(legalStatusSchema.parse(legalStatus(null, false, null, at(0), null))).toBeTruthy();
  });
});

/**
 * M17b (O3, R1): a subscription runs on the old terms; a material change applies from the company's next paid period.
 * The effective date is the first paid-period boundary at or after max(termsEffectiveFrom, coveredBeforeNotice), and
 * that max itself when no boundary is that late. Both intervals. Notice 2026-11-10, effective 2026-12-10.
 */
describe('termsEffectiveAt (O3, R1)', () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const v = sample({ termsNoticeFrom: '2026-11-10T00:00:00.000Z', termsEffectiveFrom: '2026-12-10T00:00:00.000Z' });
  const base: LegalSubscription = { status: 'ACTIVE', interval: 'MONTHLY', trialEndsAt: null, periodEndsAt: null, graceEndsAt: null, cancelsAt: null, periodStartsAt: null, earlierPeriodStarts: [] };
  const iso = (x: Date) => x.toISOString();

  describe('MONTHLY: paid Nov 1 to Dec 1 before the notice (covered to Dec 1)', () => {
    const covered = d('2026-12-01');
    it('renewed on Dec 1 after the notice: Jan 1, the start of the first period paid on the new terms', () => {
      const renewed = { ...base, periodStartsAt: d('2026-12-01'), periodEndsAt: d('2027-01-01') };
      expect(iso(termsEffectiveAt(v, renewed, covered))).toBe(iso(d('2027-01-01')));
    });
    it('lapsed (no period reaches Dec 10): Dec 10', () => {
      const lapsed = { ...base, periodStartsAt: d('2026-11-01'), periodEndsAt: d('2026-12-01') };
      expect(iso(termsEffectiveAt(v, lapsed, covered))).toBe(iso(d('2026-12-10')));
    });
  });

  describe('ANNUAL: a renewal for Jan 1 2027 to Jan 1 2028, paid early', () => {
    const prepaid = { ...base, interval: 'ANNUAL' as const, earlierPeriodStarts: [d('2026-01-01')], periodStartsAt: d('2027-01-01'), periodEndsAt: d('2028-01-01') };
    it('paid on Oct 1, before the notice (covered to Jan 1 2028): the following Jan 1, not Jan 1 2027', () => {
      expect(iso(termsEffectiveAt(v, prepaid, d('2028-01-01')))).toBe(iso(d('2028-01-01')));
    });
    it('the same renewal paid after the notice (covered to Jan 1 2027 by the one before): Jan 1 2027', () => {
      expect(iso(termsEffectiveAt(v, prepaid, d('2027-01-01')))).toBe(iso(d('2027-01-01')));
    });
    it('no SUBSCRIPTION_RENEWED rows before the notice: the first boundary at or after termsEffectiveFrom, Jan 1 2027', () => {
      expect(iso(termsEffectiveAt(v, prepaid, null))).toBe(iso(d('2027-01-01')));
    });
    it('legalStatus passes coveredBeforeNotice through: mustAccept flips at Jan 1 2028, not 1 ms before', () => {
      expect(legalStatus(v, false, prepaid, new Date(d('2028-01-01').getTime() - 1), d('2028-01-01'))).toMatchObject({ mustAccept: false, effectiveFrom: iso(d('2028-01-01')) });
      expect(legalStatus(v, false, prepaid, d('2028-01-01'), d('2028-01-01')).mustAccept).toBe(true);
    });
  });

  it('a minor change: termsEffectiveFrom, whatever is covered and however the periods fall', () => {
    const minor = { ...v, material: false };
    expect(iso(termsEffectiveAt(minor, { ...base, periodStartsAt: d('2026-12-01'), periodEndsAt: d('2027-01-01') }, d('2026-12-01')))).toBe(v.termsEffectiveFrom);
    const annual: LegalSubscription = { ...base, interval: 'ANNUAL', periodStartsAt: d('2027-01-01'), periodEndsAt: d('2028-01-01') };
    expect(iso(termsEffectiveAt(minor, annual, d('2028-01-01')))).toBe(v.termsEffectiveFrom);
  });

  it('no subscription rows before the notice: the first boundary at or after termsEffectiveFrom, either interval', () => {
    expect(iso(termsEffectiveAt(v, { ...base, periodStartsAt: d('2026-11-20'), periodEndsAt: d('2026-12-20') }, null))).toBe(iso(d('2026-12-20')));
    // A boundary exactly at termsEffectiveFrom is that date.
    expect(iso(termsEffectiveAt(v, { ...base, periodStartsAt: d('2026-12-10'), periodEndsAt: d('2027-01-10') }, null))).toBe(v.termsEffectiveFrom);
    // No boundary that late, or no subscription at all: termsEffectiveFrom.
    expect(iso(termsEffectiveAt(v, { ...base, periodStartsAt: d('2026-11-01'), periodEndsAt: d('2026-12-01') }, null))).toBe(v.termsEffectiveFrom);
    expect(iso(termsEffectiveAt(v, null, null))).toBe(v.termsEffectiveFrom);
  });

  it('covered past every boundary (or no subscription row): the covered end itself', () => {
    expect(iso(termsEffectiveAt(v, null, d('2027-02-01')))).toBe(iso(d('2027-02-01')));
    expect(iso(termsEffectiveAt(v, { ...base, periodStartsAt: d('2026-11-01'), periodEndsAt: d('2026-12-01') }, d('2027-02-01')))).toBe(iso(d('2027-02-01')));
  });

  it('a covered end before termsEffectiveFrom does not pull the date earlier', () => {
    expect(iso(termsEffectiveAt(v, { ...base, periodStartsAt: d('2026-11-20'), periodEndsAt: d('2026-12-20') }, d('2026-11-01')))).toBe(iso(d('2026-12-20')));
  });
});
