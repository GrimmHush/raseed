import { describe, expect, it } from 'vitest';
import { LEGAL_VERSION_MAX, LEGAL_VERSIONS, legalVersionProblems } from './legal';
import { signupSchema } from './schemas/auth';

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
      expect(legalVersionProblems({ terms: '2027-01-01', privacy: 'p'.repeat(LEGAL_VERSION_MAX) })).toEqual([]);
      expect(legalVersionProblems(null)).toEqual([]);
    });

    it.each([
      ['a leading space', { terms: ' 2027-01-01', privacy: '2027-01-01' }, 'terms: has surrounding whitespace'],
      ['a trailing newline', { terms: '2027-01-01', privacy: '2027-01-01\n' }, 'privacy: has surrounding whitespace'],
      ['an empty value', { terms: '', privacy: '2027-01-01' }, 'terms: is empty'],
      ['one character over the cap', { terms: '2027-01-01', privacy: 'p'.repeat(LEGAL_VERSION_MAX + 1) }, `privacy: is longer than ${LEGAL_VERSION_MAX} characters`],
    ])('refuses %s', (_name, versions, problem) => {
      expect(legalVersionProblems(versions)).toContain(problem);
    });
  });
});
