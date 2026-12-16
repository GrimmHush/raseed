import { z } from 'zod';
import type { BillingIntervalValue } from './enums';
import { TERMS_MATERIAL_NOTICE_DAYS } from './terms';
import { addInterval, cancelScheduled, resolveSubscription, type SubscriptionTimes } from './subscription';

/**
 * M16 (O2, Ruling M16-g) and M17 (O2, M17-l, M17-r, D-147): the published Terms version in the shape the M17 flow reads.
 * M17c (C3): no longer a constant. `LegalVersionsProvider` (apps/api) adapts the latest `terms_versions` row to it:
 * - `terms` and `privacy` are the row's `version` (one version covers both documents);
 * - `termsNoticeFrom` is its `publishedAt`, `termsEffectiveFrom` its `effectiveAt` (ISO instants);
 * - `material` is `isMaterial`.
 * Null while no version is published (dormant). Task 2 of M17c replaces the accept-or-cancel flow that reads it.
 */
export interface LegalVersions {
  terms: string;
  privacy: string;
  termsNoticeFrom: string;
  termsEffectiveFrom: string;
  material: boolean;
}

export const LEGAL_VERSION_MAX = 40;

/** D-147 (the Terms draft §2): a material change is announced at least this many days before it takes effect. */
export const TERMS_NOTICE_DAYS = TERMS_MATERIAL_NOTICE_DAYS;

const versionField = z.string().trim().min(1).max(LEGAL_VERSION_MAX);

/**
 * M17 (O2): `POST /company/terms-acceptance`, a manager's click-through. Both versions must be the current ones (422
 * TERMS_NOT_ACCEPTED otherwise, as at signup); `capacity` is what the manager types for the capacity they accept in
 * ("Director", "Owner"); `authority` is the required "I confirm I am authorised to accept for <company>" tick.
 */
export const termsAcceptanceSchema = z.object({
  termsVersion: versionField,
  privacyVersion: versionField,
  capacity: z.string().trim().min(2).max(80),
  authority: z.literal(true),
});
export type TermsAcceptanceInput = z.infer<typeof termsAcceptanceSchema>;

/**
 * The subscription columns the terms rules read: the stored paid-period boundaries (`termsEffectiveAt`), the status and
 * the scheduled cancel (`legalStatus`), and the interval (only `termsNoticeEffectiveAt`, to project a renewal).
 */
export type LegalSubscription = SubscriptionTimes & {
  interval: BillingIntervalValue;
  periodStartsAt: Date | null;
  earlierPeriodStarts: readonly Date[];
};

/**
 * M17b (O3, R1; reverses D-151's ruling 9): when `versions` takes effect for one company. A subscription runs on the
 * terms it was paid under; a material change applies from the company's next paid period, for both intervals:
 * - the threshold is `max(termsEffectiveFrom, coveredBeforeNotice)`; `coveredBeforeNotice` is the latest paid-period
 *   end of the company's renewals paid before `termsNoticeFrom` (`coveredBeforeNotice` in the API), null with none;
 * - the date is the first paid-period boundary at or after the threshold, from the stored starts
 *   (`earlierPeriodStarts`, `periodStartsAt`) and `periodEndsAt`; with no boundary that late (no paid period reaches
 *   it, or no subscription row), it is the threshold itself.
 * Using the stored starts, not `periodEndsAt` alone, keeps a renewal paid early after the notice from moving the date
 * a period on: it keeps the renewal's start (the old period end) among the starts.
 * A minor change (notice plus continued use) takes effect at `termsEffectiveFrom`.
 */
export function termsEffectiveAt(
  versions: LegalVersions,
  sub: Pick<LegalSubscription, 'periodStartsAt' | 'earlierPeriodStarts' | 'periodEndsAt'> | null,
  coveredBeforeNotice: Date | null,
): Date {
  const effective = Date.parse(versions.termsEffectiveFrom);
  if (!versions.material) return new Date(effective);
  const threshold = termsThreshold(versions, coveredBeforeNotice);
  return new Date(firstBoundaryFrom(sub, threshold) ?? threshold);
}

/** R1's threshold for a material change: max(termsEffectiveFrom, coveredBeforeNotice). */
function termsThreshold(versions: LegalVersions, coveredBeforeNotice: Date | null): number {
  return Math.max(Date.parse(versions.termsEffectiveFrom), coveredBeforeNotice?.getTime() ?? -Infinity);
}

/** The first stored paid-period boundary (`earlierPeriodStarts`, `periodStartsAt`, `periodEndsAt`) at or after `threshold`. */
function firstBoundaryFrom(sub: Pick<LegalSubscription, 'periodStartsAt' | 'earlierPeriodStarts' | 'periodEndsAt'> | null, threshold: number): number | null {
  if (!sub) return null;
  const boundaries = [...sub.earlierPeriodStarts, ...(sub.periodStartsAt ? [sub.periodStartsAt] : []), ...(sub.periodEndsAt ? [sub.periodEndsAt] : [])]
    .map((d) => d.getTime())
    .filter((t) => t >= threshold)
    .sort((a, b) => a - b);
  return boundaries[0] ?? null;
}

/**
 * M17b fix round 1 (I1, controller ruling): the date the terms-notice email states. At notice time a company's current
 * period usually ends before `termsEffectiveFrom`, so `termsEffectiveAt` would answer the threshold, and then, once the
 * company renews, the next period's start. The email states that projected date instead:
 * - a stored boundary at or after the threshold, as `termsEffectiveAt` finds it, is that date;
 * - otherwise, for an ACTIVE or GRACE company with a paid period and no scheduled cancel, `periodEndsAt` rolled forward
 *   by its interval (`addInterval`, as an on-time renewal does) until it reaches the threshold.
 * `periodStart` says the date is the start of a billing period (the email then says so). Otherwise (a minor change, a
 * scheduled cancel, a trial, a lapsed company, no subscription row) it is `termsEffectiveAt`'s date, not a period start.
 * `GET /legal/status` keeps `termsEffectiveAt`, the real rule.
 */
export function termsNoticeEffectiveAt(
  versions: LegalVersions,
  sub: Pick<LegalSubscription, 'status' | 'interval' | 'periodStartsAt' | 'earlierPeriodStarts' | 'periodEndsAt' | 'cancelsAt'> | null,
  coveredBeforeNotice: Date | null,
): { at: Date; periodStart: boolean } {
  const real = termsEffectiveAt(versions, sub, coveredBeforeNotice);
  if (!versions.material) return { at: real, periodStart: false };
  const threshold = termsThreshold(versions, coveredBeforeNotice);
  const stored = firstBoundaryFrom(sub, threshold);
  if (stored !== null) return { at: new Date(stored), periodStart: true };
  if (!sub?.periodEndsAt || sub.cancelsAt !== null || (sub.status !== 'ACTIVE' && sub.status !== 'GRACE')) return { at: real, periodStart: false };
  let next = sub.periodEndsAt;
  while (next.getTime() < threshold) next = addInterval(next, sub.interval);
  return { at: next, periodStart: true };
}

/**
 * M17 (O2, M17-l, M17-r): what `GET /legal/status` answers. Instants are ISO strings.
 * - `current`: the published versions, null while none are (as shipped);
 * - `accepted`: some user of the company (a deactivated one too) holds `termsVersion = current.terms` (M17-l);
 * - `noticeFrom`: when the notice window opened; `effectiveFrom`: when the version takes effect for THIS company
 *   (`termsEffectiveAt`, with its `coveredBeforeNotice`);
 * - `mustAccept`: the blocking dialog is due for its managers (`legalStatus`);
 * - `material`: whether this version needs a click-through;
 * - `cancelsAt` (M17b O2): the scheduled cancel's date while one is scheduled and has not taken effect, else null. The
 *   objector banner (a manager who declined) states it, and the web's /me does not carry it.
 */
export const legalStatusSchema = z
  .object({
    current: z
      .object({ terms: z.string(), privacy: z.string(), termsNoticeFrom: z.string(), termsEffectiveFrom: z.string(), material: z.boolean() })
      .strict()
      .nullable(),
    accepted: z.boolean(),
    noticeFrom: z.string().datetime().nullable(),
    effectiveFrom: z.string().datetime().nullable(),
    mustAccept: z.boolean(),
    material: z.boolean(),
    cancelsAt: z.string().datetime().nullable(),
  })
  .strict();
export type LegalStatus = z.infer<typeof legalStatusSchema>;

/**
 * M17 (O2, M17-r): the terms status of one company at `now`. `mustAccept` = published && material && !accepted &&
 * !cancelScheduled && not CANCELLED && now >= the company's effective date (`termsEffectiveAt`). Once a cancel is
 * scheduled the dialog is not shown (the banner only); a CANCELLED company (effective status, a scheduled cancel that
 * took effect included) is never asked either (fix round 1 ruling): it has already left. READ_ONLY is still asked.
 * `coveredBeforeNotice` is passed to `termsEffectiveAt`.
 */
export function legalStatus(
  versions: LegalVersions | null,
  accepted: boolean,
  sub: LegalSubscription | null,
  now: Date,
  coveredBeforeNotice: Date | null,
): LegalStatus {
  if (versions === null) return { current: null, accepted: false, noticeFrom: null, effectiveFrom: null, mustAccept: false, material: false, cancelsAt: null };
  const effective = termsEffectiveAt(versions, sub, coveredBeforeNotice);
  const scheduled = sub !== null && cancelScheduled(sub, now);
  const cancelled = sub !== null && resolveSubscription(sub, now).status === 'CANCELLED';
  return {
    current: { terms: versions.terms, privacy: versions.privacy, termsNoticeFrom: versions.termsNoticeFrom, termsEffectiveFrom: versions.termsEffectiveFrom, material: versions.material },
    accepted,
    noticeFrom: new Date(Date.parse(versions.termsNoticeFrom)).toISOString(),
    effectiveFrom: effective.toISOString(),
    mustAccept: versions.material && !accepted && !scheduled && !cancelled && now.getTime() >= effective.getTime(),
    material: versions.material,
    cancelsAt: scheduled && sub.cancelsAt ? sub.cancelsAt.toISOString() : null,
  };
}
