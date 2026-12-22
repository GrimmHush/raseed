import { z } from 'zod';
import { DEFAULT_TIMEZONE } from './enums';
import { DAY_MS } from './subscription';
import { dayInZone } from './time';

/**
 * M17c (owner answers T1 to T8; controller rulings C3, C6): Terms of Service versions held in the database
 * (`terms_versions`), published with the `legal:publish` CLI. No row means dormant: no signup checkbox, no banner and no
 * emails. A version's body is Markdown, in English and Arabic.
 */

/** T3: a material change takes effect at least this many days after it is published. */
export const TERMS_MATERIAL_NOTICE_DAYS = 30;

/** T3, C6: the in-app banner stays up until this many days after `effectiveAt`. */
export const TERMS_BANNER_DAYS_AFTER = 14;

/** The `terms_versions.version` column is VARCHAR(40); a well-formed version is far shorter. */
export const TERMS_VERSION_MAX = 40;

/**
 * A version is its publication day, `YYYY-MM-DD`, with `.N` (1 to 9) for a second one that day. One digit keeps plain
 * string order equal to version order, in TypeScript and in SQL (`ORDER BY version`), and the CHECK on the column
 * holds the same pattern. `current` (the public route's word) can never be a version.
 */
export const TERMS_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}(\.[1-9])?$/;

/** The method a `terms_acceptances` row was recorded by (T1, T6). */
export const TERMS_ACCEPTANCE_METHODS = ['SIGNUP', 'CONTINUED_USE'] as const;
export type TermsAcceptanceMethod = (typeof TERMS_ACCEPTANCE_METHODS)[number];

/** A version as the CLI drafts it and the API reads it from the database. */
export interface TermsVersionDraft {
  version: string;
  publishedAt: Date;
  effectiveAt: Date;
  isMaterial: boolean;
  summaryEn: string;
  summaryAr: string;
  bodyEn: string;
  bodyAr: string;
}

/** T2: one version as `GET /legal/terms/current` and `GET /legal/terms/:version` serve it (instants as ISO strings). */
export const termsVersionSchema = z
  .object({
    version: z.string(),
    publishedAt: z.string().datetime(),
    effectiveAt: z.string().datetime(),
    isMaterial: z.boolean(),
    summaryEn: z.string(),
    summaryAr: z.string(),
    bodyEn: z.string(),
    bodyAr: z.string(),
  })
  .strict();
export type TermsVersion = z.infer<typeof termsVersionSchema>;

/** `GET /legal/terms/current`: the latest published version, null while none is (dormant, C3). */
export const termsCurrentSchema = z.object({ current: termsVersionSchema.nullable() }).strict();
export type TermsCurrent = z.infer<typeof termsCurrentSchema>;

/** Fix round 1 (M8): a version without its summaries and bodies, all the signup form needs. */
export const termsVersionMetaSchema = termsVersionSchema.pick({ version: true, publishedAt: true, effectiveAt: true, isMaterial: true }).strict();
export type TermsVersionMeta = z.infer<typeof termsVersionMetaSchema>;

/** `GET /legal/terms/current/meta`: the latest version's label and dates, null while none is; cacheable for 60 s. */
export const termsCurrentMetaSchema = z.object({ current: termsVersionMetaSchema.nullable() }).strict();
export type TermsCurrentMeta = z.infer<typeof termsCurrentMetaSchema>;

/** M17c Task 3: `GET /legal/terms`, every published version's label and dates, newest first, no texts (the version list). */
export const termsVersionListSchema = z.object({ versions: z.array(termsVersionMetaSchema) }).strict();
export type TermsVersionList = z.infer<typeof termsVersionListSchema>;

/** A version's wire form. */
export function toTermsVersion(row: TermsVersionDraft): TermsVersion {
  return {
    version: row.version,
    publishedAt: row.publishedAt.toISOString(),
    effectiveAt: row.effectiveAt.toISOString(),
    isMaterial: row.isMaterial,
    summaryEn: row.summaryEn,
    summaryAr: row.summaryAr,
    bodyEn: row.bodyEn,
    bodyAr: row.bodyAr,
  };
}

/** Whether `version` is well formed: the pattern, and a real calendar day. */
export function isTermsVersion(version: string): boolean {
  if (!TERMS_VERSION_PATTERN.test(version)) return false;
  const day = version.slice(0, 10);
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

/** Version order (a sort comparator). Equal to plain string order for well-formed versions. */
export function compareTermsVersions(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** D-199: how the legal drafts mark a fact the owner must supply (`[[FILL: postal address]]`). */
export const TERMS_PLACEHOLDER_MARK = '[[FILL:';

/**
 * C3: what a version must be to be published. Returns the problems found, none when it is fine.
 * - `version` well formed (`isTermsVersion`), not dated after its publication day in Africa/Nairobi, and later than
 *   `latest`'s ("versions only increase");
 * - `effectiveAt` not before `publishedAt`, and for a material change at least TERMS_MATERIAL_NOTICE_DAYS after it;
 * - `effectiveAt` not before `latest`'s (one date for everyone, T4: an older version can never take effect last);
 * - not minor while `latest` is material and not yet in effect (only a material version can follow it until then);
 * - both summaries and both bodies non-empty, and none still holding a `[[FILL: ...]]` placeholder (D-199: the drafts
 *   mark the facts the owner must supply that way, so a draft cannot be published with a gap in it).
 */
export function termsVersionProblems(
  v: TermsVersionDraft,
  latest: { version: string; effectiveAt: Date; isMaterial: boolean } | null,
): string[] {
  const problems: string[] = [];
  if (!isTermsVersion(v.version)) problems.push('version: must be YYYY-MM-DD, or YYYY-MM-DD.N (N from 1 to 9) for a second one that day');
  else {
    // I3: the label names its publication day, or an earlier one (drafted, then published late); never a later day,
    // which would let a version claim a place in the order it has not reached. The day is Nairobi's, as the CLI's dates.
    const publishedDay = Number.isFinite(v.publishedAt.getTime()) ? dayInZone(v.publishedAt, DEFAULT_TIMEZONE) : null;
    if (publishedDay && v.version.slice(0, 10) > publishedDay) {
      problems.push(`version: must not be dated after the day it is published (${DEFAULT_TIMEZONE}), ${publishedDay}`);
    }
    if (latest && compareTermsVersions(v.version, latest.version) <= 0) {
      problems.push(`version: must be later than the latest published version, ${latest.version}`);
    }
  }
  const published = v.publishedAt.getTime();
  const effective = v.effectiveAt.getTime();
  if (!Number.isFinite(effective)) problems.push('effectiveAt: is not a valid instant');
  else if (effective < published) problems.push('effectiveAt: is before publishedAt');
  else if (v.isMaterial && effective < published + TERMS_MATERIAL_NOTICE_DAYS * DAY_MS) {
    problems.push(`effectiveAt: a material change takes effect at least ${TERMS_MATERIAL_NOTICE_DAYS} days after it is published`);
  }
  if (latest && Number.isFinite(effective) && effective < latest.effectiveAt.getTime()) {
    problems.push(`effectiveAt: is before the latest published version takes effect (${latest.effectiveAt.toISOString()})`);
  }
  // Task 2 review M8: a material version waiting for its date stays the latest until then; a minor one published over it
  // would take its place (and its banner and notice) before the material change took effect.
  if (latest?.isMaterial && !v.isMaterial && v.publishedAt.getTime() < latest.effectiveAt.getTime()) {
    problems.push(
      `isMaterial: the material version ${latest.version} takes effect at ${latest.effectiveAt.toISOString()}; until then only a material version can follow it`,
    );
  }
  for (const key of ['summaryEn', 'summaryAr', 'bodyEn', 'bodyAr'] as const) {
    if (v[key].trim().length === 0) problems.push(`${key}: is empty`);
    else if (v[key].includes(TERMS_PLACEHOLDER_MARK)) problems.push(`${key}: still has a ${TERMS_PLACEHOLDER_MARK} placeholder to fill`);
  }
  return problems;
}

/** T3, C6: the banner's window, `[publishedAt, effectiveAt + TERMS_BANNER_DAYS_AFTER days)`, and whether `now` is in it. */
export function bannerWindow(v: { publishedAt: Date; effectiveAt: Date }, now: Date): { from: Date; until: Date; open: boolean } {
  const from = v.publishedAt;
  const until = new Date(v.effectiveAt.getTime() + TERMS_BANNER_DAYS_AFTER * DAY_MS);
  return { from, until, open: now.getTime() >= from.getTime() && now.getTime() < until.getTime() };
}
