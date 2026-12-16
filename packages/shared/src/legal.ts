import { z } from 'zod';
import { bannerWindow } from './terms';

/**
 * M16 (O2, Ruling M16-g) and M17c (C3): the published Terms version in the shape signup and `billing:refund-unused`
 * read. `LegalVersionsProvider` (apps/api) adapts the latest `terms_versions` row to it:
 * - `terms` and `privacy` are the row's `version` (one version covers both documents);
 * - `termsNoticeFrom` is its `publishedAt`, `termsEffectiveFrom` its `effectiveAt` (ISO instants);
 * - `material` is `isMaterial`.
 * Null while no version is published (dormant).
 */
export interface LegalVersions {
  terms: string;
  privacy: string;
  termsNoticeFrom: string;
  termsEffectiveFrom: string;
  material: boolean;
}

export const LEGAL_VERSION_MAX = 40;

/**
 * M17c (T3, T5, C6, C7): what `GET /legal/status` answers. Acceptance is by continued use (T6), so nothing is asked of
 * anyone: there is no `accepted` or `mustAccept`. Instants are ISO strings.
 * - `current`: the latest published version's label, null while none is (dormant);
 * - `effectiveAt`: when it takes effect, for every company alike (T4);
 * - `bannerFrom`, `bannerUntil`: the banner's window, `[publishedAt, effectiveAt + TERMS_BANNER_DAYS_AFTER days)`;
 * - `dismissed`: the caller dismissed the banner of `current` (stored per user and version, C6);
 * - `cancelsAt` (M17b O2, T7): the scheduled cancel's date while one is scheduled and has not taken effect, else null.
 *   Answered while dormant too: the scheduled-cancel banner does not depend on a terms version.
 */
export const legalStatusSchema = z
  .object({
    current: z.string().nullable(),
    effectiveAt: z.string().datetime().nullable(),
    bannerFrom: z.string().datetime().nullable(),
    bannerUntil: z.string().datetime().nullable(),
    dismissed: z.boolean(),
    cancelsAt: z.string().datetime().nullable(),
  })
  .strict();
export type LegalStatus = z.infer<typeof legalStatusSchema>;

/** `GET /legal/status` from the latest version (null: dormant), the caller's dismissal of it, and the scheduled cancel. */
export function legalStatus(
  latest: { version: string; publishedAt: Date; effectiveAt: Date } | null,
  dismissed: boolean,
  cancelsAt: Date | null,
): LegalStatus {
  const cancels = cancelsAt ? cancelsAt.toISOString() : null;
  if (latest === null) return { current: null, effectiveAt: null, bannerFrom: null, bannerUntil: null, dismissed: false, cancelsAt: cancels };
  const window = bannerWindow(latest, latest.publishedAt);
  return {
    current: latest.version,
    effectiveAt: latest.effectiveAt.toISOString(),
    bannerFrom: window.from.toISOString(),
    bannerUntil: window.until.toISOString(),
    dismissed,
    cancelsAt: cancels,
  };
}
