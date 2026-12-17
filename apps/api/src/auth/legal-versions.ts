import { Injectable } from '@nestjs/common';
import type { LegalVersions, TermsVersionDraft } from '@raseed/shared';
import { PrismaService } from '../prisma/prisma.service';

const COLUMNS = {
  version: true,
  publishedAt: true,
  effectiveAt: true,
  isMaterial: true,
  summaryEn: true,
  summaryAr: true,
  bodyEn: true,
  bodyAr: true,
} as const;

/**
 * M17c (T1, T2, C3): the published Terms versions, read from `terms_versions` (platform-global, no RLS, so the unscoped
 * app client reads it with or without a tenant). It replaces the `LEGAL_VERSIONS` constant: no row means dormant. No
 * cache, so a version the `legal:publish` CLI adds is seen on the next read.
 *
 * "Current" is the latest version published (`ORDER BY version DESC`: plain string order is version order,
 * `TERMS_VERSION_PATTERN`). Every reader uses that one rule: signup's checkbox and its check, `GET /legal/terms/current`,
 * `GET /legal/status` and the terms-notice job. (`GET /legal/status` and the banner POSTs apply it on the request's own
 * transaction client instead, `LegalService.latestMeta`: this provider reads through `prisma.raw`, a second pool
 * connection, which a handler holding the interceptor's connection must not take; final review I1.) (Continued use reads the version in effect instead, `ContinuedUseService`.) A test controls it by publishing a row, or by `jest.spyOn(provider, 'current')`.
 */
@Injectable()
export class LegalVersionsProvider {
  constructor(private readonly prisma: PrismaService) {}

  /** The latest published version, or null while none is. */
  latest(): Promise<TermsVersionDraft | null> {
    return this.prisma.raw.termsVersion.findFirst({ select: COLUMNS, orderBy: { version: 'desc' } });
  }

  /** The latest published version's label and dates, without its texts (fix round 1, M8), or null while none is. */
  latestMeta(): Promise<Pick<TermsVersionDraft, 'version' | 'publishedAt' | 'effectiveAt' | 'isMaterial'> | null> {
    return this.prisma.raw.termsVersion.findFirst({
      select: { version: true, publishedAt: true, effectiveAt: true, isMaterial: true },
      orderBy: { version: 'desc' },
    });
  }

  /** One version by its exact label, or null. */
  find(version: string): Promise<TermsVersionDraft | null> {
    return this.prisma.raw.termsVersion.findUnique({ where: { version }, select: COLUMNS });
  }

  /**
   * M17c (T8, C8): the latest MATERIAL version's label and dates, or null while none is published. `billing:refund`
   * checks TERMS_CHANGE against its `effectiveAt` (a later minor version does not reopen or close the window).
   */
  latestMaterial(): Promise<Pick<TermsVersionDraft, 'version' | 'publishedAt' | 'effectiveAt' | 'isMaterial'> | null> {
    return this.prisma.raw.termsVersion.findFirst({
      select: { version: true, publishedAt: true, effectiveAt: true, isMaterial: true },
      where: { isMaterial: true },
      orderBy: { version: 'desc' },
    });
  }

  /** Every version's label and dates, newest first, without the texts (M17c Task 3: `GET /legal/terms`, the version list). */
  listMeta(): Promise<Pick<TermsVersionDraft, 'version' | 'publishedAt' | 'effectiveAt' | 'isMaterial'>[]> {
    return this.prisma.raw.termsVersion.findMany({
      select: { version: true, publishedAt: true, effectiveAt: true, isMaterial: true },
      orderBy: { version: 'desc' },
    });
  }

  /**
   * The latest version in the M16 shape (`LegalVersions`), for the readers that still take it: signup's clickwrap check
   * (AuthService). `terms` and `privacy` are the version (one version covers both
   * documents), `termsNoticeFrom` is `publishedAt` and `termsEffectiveFrom` is `effectiveAt`. It reads the label and dates
   * only (`latestMeta`), never the bodies (up to 1 MB each), which signup does not need (final review I1).
   */
  async current(): Promise<LegalVersions | null> {
    const row = await this.latestMeta();
    return row === null ? null : toLegalVersions(row);
  }
}

/** A `terms_versions` row in the M16/M17 shape. */
export function toLegalVersions(row: Pick<TermsVersionDraft, 'version' | 'publishedAt' | 'effectiveAt' | 'isMaterial'>): LegalVersions {
  return {
    terms: row.version,
    privacy: row.version,
    termsNoticeFrom: row.publishedAt.toISOString(),
    termsEffectiveFrom: row.effectiveAt.toISOString(),
    material: row.isMaterial,
  };
}
