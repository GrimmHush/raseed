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
