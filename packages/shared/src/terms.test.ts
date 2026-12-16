import { describe, expect, it } from 'vitest';
import { DAY_MS } from './subscription';
import {
  TERMS_BANNER_DAYS_AFTER,
  TERMS_MATERIAL_NOTICE_DAYS,
  bannerWindow,
  compareTermsVersions,
  termsVersionProblems,
  termsVersionSchema,
  type TermsVersionDraft,
} from './terms';

const PUBLISHED = new Date('2027-01-01T09:00:00.000Z');

/** A valid material draft, effective exactly 30 days after it is published. */
const draft = (over: Partial<TermsVersionDraft> = {}): TermsVersionDraft => ({
  version: '2027-01-01',
  publishedAt: PUBLISHED,
  effectiveAt: new Date(PUBLISHED.getTime() + 30 * DAY_MS),
  isMaterial: true,
  summaryEn: 'What changed.',
  summaryAr: 'ما الذي تغيّر.',
  bodyEn: '# Terms',
  bodyAr: '# الشروط',
  ...over,
});

describe('termsVersionProblems (M17c T2, C3)', () => {
  it('accepts a well-formed material version with exactly 30 days of notice', () => {
    expect(termsVersionProblems(draft(), null)).toEqual([]);
  });

  it(`refuses a material version effective 1 ms short of ${TERMS_MATERIAL_NOTICE_DAYS} days after publishing`, () => {
    expect(termsVersionProblems(draft({ effectiveAt: new Date(PUBLISHED.getTime() + 30 * DAY_MS - 1) }), null)).toEqual([
      `effectiveAt: a material change takes effect at least ${TERMS_MATERIAL_NOTICE_DAYS} days after it is published`,
    ]);
  });

  it('lets a minor version take effect at once, but never before it is published', () => {
    expect(termsVersionProblems(draft({ isMaterial: false, effectiveAt: PUBLISHED }), null)).toEqual([]);
    expect(termsVersionProblems(draft({ isMaterial: false, effectiveAt: new Date(PUBLISHED.getTime() - 1) }), null)).toEqual([
      'effectiveAt: is before publishedAt',
    ]);
  });

  it.each([
    ['a word', 'current'],
    ['a non-date', 'v2'],
    ['an impossible date', '2027-02-30'],
    ['a two-digit suffix', '2027-01-01.10'],
    ['a zero suffix', '2027-01-01.0'],
    ['surrounding whitespace', ' 2027-01-01'],
  ])('refuses %s as a version', (_name, version) => {
    expect(termsVersionProblems(draft({ version }), null)).toContain('version: must be YYYY-MM-DD, or YYYY-MM-DD.N (N from 1 to 9) for a second one that day');
  });

  it('accepts a same-day suffix', () => {
    expect(termsVersionProblems(draft({ version: '2027-01-01.2' }), null)).toEqual([]);
  });

  it.each(['summaryEn', 'summaryAr', 'bodyEn', 'bodyAr'] as const)('refuses an empty %s', (key) => {
    expect(termsVersionProblems(draft({ [key]: '   ' }), null)).toEqual([`${key}: is empty`]);
  });

  it('versions only increase, and a new version never takes effect before the latest one', () => {
    const latest = { version: '2027-01-01', effectiveAt: new Date('2027-02-01T00:00:00.000Z') };
    expect(termsVersionProblems(draft({ version: '2027-01-01' }), latest)).toContain('version: must be later than the latest published version, 2027-01-01');
    expect(termsVersionProblems(draft({ version: '2026-12-31' }), latest)).toContain('version: must be later than the latest published version, 2027-01-01');
    expect(termsVersionProblems(draft({ version: '2027-01-01.1', effectiveAt: new Date('2027-02-01T00:00:00.000Z') }), latest)).toEqual([]);
    expect(
      termsVersionProblems(draft({ version: '2027-01-02', isMaterial: false, effectiveAt: new Date('2027-01-31T23:59:59.999Z') }), latest),
    ).toEqual(['effectiveAt: is before the latest published version takes effect (2027-02-01T00:00:00.000Z)']);
  });
});

describe('compareTermsVersions', () => {
  it('orders by date, then by the same-day suffix, as plain string order does', () => {
    const sorted = ['2027-01-02', '2027-01-01.2', '2026-12-31', '2027-01-01', '2027-01-01.1'].sort(compareTermsVersions);
    expect(sorted).toEqual(['2026-12-31', '2027-01-01', '2027-01-01.1', '2027-01-01.2', '2027-01-02']);
    expect([...sorted].sort()).toEqual(sorted);
  });
});

describe('bannerWindow (T3, C6)', () => {
  const v = { publishedAt: PUBLISHED, effectiveAt: new Date('2027-02-01T00:00:00.000Z') };
  const until = new Date(v.effectiveAt.getTime() + TERMS_BANNER_DAYS_AFTER * DAY_MS);

  it(`runs from publishedAt until ${TERMS_BANNER_DAYS_AFTER} days after effectiveAt`, () => {
    expect(bannerWindow(v, PUBLISHED)).toEqual({ from: PUBLISHED, until, open: true });
  });

  it('is closed 1 ms before publishing and at the end instant, open 1 ms before it', () => {
    expect(bannerWindow(v, new Date(PUBLISHED.getTime() - 1)).open).toBe(false);
    expect(bannerWindow(v, new Date(until.getTime() - 1)).open).toBe(true);
    expect(bannerWindow(v, until).open).toBe(false);
  });
});

describe('termsVersionSchema (the public routes)', () => {
  it('parses a row as the API serves it, ISO instants', () => {
    const wire = {
      version: '2027-01-01',
      publishedAt: '2027-01-01T09:00:00.000Z',
      effectiveAt: '2027-01-31T09:00:00.000Z',
      isMaterial: true,
      summaryEn: 's',
      summaryAr: 'م',
      bodyEn: 'b',
      bodyAr: 'ب',
    };
    expect(termsVersionSchema.parse(wire)).toEqual(wire);
    expect(termsVersionSchema.safeParse({ ...wire, extra: 1 }).success).toBe(false);
  });
});
