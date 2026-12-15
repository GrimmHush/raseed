/**
 * M16 (O2, Ruling M16-g, audit-15 L17): the published Terms of Service and Privacy Policy versions a new company
 * accepts at signup. `null` until counsel-reviewed text is published: while null the signup form renders no
 * checkbox and the API ignores `acceptTerms`, `termsVersion` and `privacyVersion`. Once set, signup requires
 * `acceptTerms: true` with both versions equal to these (422 TERMS_NOT_ACCEPTED), and stores them on the signup
 * owner's `users` row with `termsAcceptedAt` = the company's `createdAt`. Users a manager creates later are covered
 * by the company's acceptance; there is no re-acceptance flow yet (a new version only changes what new signups
 * record). Setting this needs the documents served where the checkbox links to.
 */
export interface LegalVersions {
  terms: string;
  privacy: string;
}

export const LEGAL_VERSION_MAX = 40;

export const LEGAL_VERSIONS: LegalVersions | null = null;

/**
 * M16 final review M3: what a version must be for signup to accept it. The API trims the incoming `termsVersion` and
 * `privacyVersion` and caps them at LEGAL_VERSION_MAX (`signupSchema`, `schemas/auth.ts`), then compares them with
 * LEGAL_VERSIONS exactly; a constant with surrounding spaces, empty, or longer than the cap (the column is VARCHAR(40))
 * could never match, and every signup would get 422 once it is set. Returns the problems found, none when it is fine.
 * `legal.test.ts` runs it on LEGAL_VERSIONS.
 */
export function legalVersionProblems(versions: LegalVersions | null): string[] {
  if (versions === null) return [];
  const problems: string[] = [];
  for (const key of ['terms', 'privacy'] as const) {
    const value = versions[key];
    if (value !== value.trim()) problems.push(`${key}: has surrounding whitespace`);
    if (value.trim().length === 0) problems.push(`${key}: is empty`);
    if (value.length > LEGAL_VERSION_MAX) problems.push(`${key}: is longer than ${LEGAL_VERSION_MAX} characters`);
  }
  return problems;
}
