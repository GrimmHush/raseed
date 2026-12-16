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
  const monthly: LegalSubscription = { status: 'ACTIVE', interval: 'MONTHLY', trialEndsAt: null, periodEndsAt: new Date(effectiveAt + 10 * DAY_MS), graceEndsAt: null, cancelsAt: null, periodStartsAt: new Date(effectiveAt - 20 * DAY_MS), earlierPeriodStarts: [] };
  const at = (ms: number) => new Date(effectiveAt + ms);

  it('while nothing is published: nothing to accept, nothing due', () => {
    expect(legalStatus(null, false, monthly, at(DAY_MS))).toEqual({ current: null, accepted: false, noticeFrom: null, effectiveFrom: null, mustAccept: false, material: false });
  });

  it('an unaccepted material version: mustAccept flips at effectiveFrom, not 1 ms before', () => {
    expect(legalStatus(v, false, monthly, at(-1)).mustAccept).toBe(false);
    expect(legalStatus(v, false, monthly, at(0))).toEqual({
      current: v,
      accepted: false,
      noticeFrom: '2027-01-01T00:00:00.000Z',
      effectiveFrom: '2027-01-31T00:00:00.000Z',
      mustAccept: true,
      material: true,
    });
  });

  it('each conjunct on its own keeps it false: accepted, minor, a scheduled cancel', () => {
    expect(legalStatus(v, true, monthly, at(0)).mustAccept).toBe(false);
    expect(legalStatus({ ...v, material: false }, false, monthly, at(0)).mustAccept).toBe(false);
    expect(legalStatus(v, false, { ...monthly, cancelsAt: monthly.periodEndsAt }, at(0)).mustAccept).toBe(false);
  });

  it('a CANCELLED company is never asked, a scheduled cancel that took effect included; READ_ONLY still is (fix round 1)', () => {
    const tookEffect = { ...monthly, cancelsAt: at(-DAY_MS) };
    expect(legalStatus(v, false, tookEffect, at(0)).mustAccept).toBe(false);
    expect(legalStatus(v, false, { ...monthly, status: 'CANCELLED' }, at(0)).mustAccept).toBe(false);
    expect(legalStatus(v, false, { ...monthly, status: 'READ_ONLY', periodEndsAt: null }, at(0)).mustAccept).toBe(true);
  });

  it('an ANNUAL company: a material change takes effect at the first paid-period boundary at or after termsEffectiveFrom', () => {
    const annual: LegalSubscription = { ...monthly, interval: 'ANNUAL', periodStartsAt: at(40 * DAY_MS - 365 * DAY_MS), periodEndsAt: at(40 * DAY_MS) };
    expect(termsEffectiveAt(v, annual).toISOString()).toBe(at(40 * DAY_MS).toISOString());
    expect(legalStatus(v, false, annual, at(40 * DAY_MS - 1)).mustAccept).toBe(false);
    expect(legalStatus(v, false, annual, at(40 * DAY_MS))).toMatchObject({ mustAccept: true, effectiveFrom: at(40 * DAY_MS).toISOString() });
    // A period that ends before the effective date (no paid boundary reaches it): the effective date.
    expect(termsEffectiveAt(v, { ...annual, periodEndsAt: at(-DAY_MS) }).toISOString()).toBe(v.termsEffectiveFrom);
    // A boundary exactly at the effective date is that date.
    expect(termsEffectiveAt(v, { ...annual, periodEndsAt: at(0) }).toISOString()).toBe(v.termsEffectiveFrom);
    // A minor change is not held to renewal.
    expect(termsEffectiveAt({ ...v, material: false }, annual).toISOString()).toBe(v.termsEffectiveFrom);
    // A MONTHLY company is not held to renewal either.
    expect(termsEffectiveAt(v, { ...monthly, periodEndsAt: at(20 * DAY_MS) }).toISOString()).toBe(v.termsEffectiveFrom);
  });

  it('an ANNUAL company that renews early after the notice is still bound at the boundary after termsEffectiveFrom, not a year later', () => {
    const renewal = at(40 * DAY_MS);
    // Paid early (before `renewal`): the new period starts at the old end; the period in progress stays among the starts.
    const renewedEarly: LegalSubscription = {
      ...monthly,
      interval: 'ANNUAL',
      earlierPeriodStarts: [new Date(renewal.getTime() - 365 * DAY_MS)],
      periodStartsAt: renewal,
      periodEndsAt: new Date(renewal.getTime() + 365 * DAY_MS),
    };
    expect(termsEffectiveAt(v, renewedEarly).toISOString()).toBe(renewal.toISOString());
    expect(legalStatus(v, false, renewedEarly, new Date(renewal.getTime() - 1)).mustAccept).toBe(false);
    expect(legalStatus(v, false, renewedEarly, renewal)).toMatchObject({ mustAccept: true, effectiveFrom: renewal.toISOString() });
  });

  it('a company with no subscription row still follows the effective date', () => {
    expect(legalStatus(v, false, null, at(0)).mustAccept).toBe(true);
  });

  it('answers the strict wire schema', () => {
    expect(legalStatusSchema.parse(legalStatus(v, false, monthly, at(0)))).toBeTruthy();
    expect(legalStatusSchema.parse(legalStatus(null, false, null, at(0)))).toBeTruthy();
  });
});
