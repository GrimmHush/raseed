import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES, legalStatus, type LegalStatus, type TermsAcceptanceInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { requireUserId } from '../tenancy/tenant-context';
import type { TenantDb } from '../tenancy/tenant.extension';
import { coveredBeforeNotice } from './covered-before-notice';

/**
 * M17 (O2, M17-l, M17-r, D-147): the terms-change flow. Dormant while `LegalVersionsProvider.current()` is null (no
 * `terms_versions` row, M17c C3): the status says nothing is due and an acceptance is 409 TERMS_NOT_PUBLISHED.
 *
 * Storage (M17-l): an acceptance is written on the accepting MANAGEMENT user's own row (`termsVersion`,
 * `privacyVersion`, `termsAcceptedAt`, `termsAcceptedCapacity`), and its history in `TERMS_ACCEPTED` audit rows. "The
 * company accepted version X" is `EXISTS users WHERE termsVersion = X` in the tenant: a user deactivated since still
 * counts, because the acceptance was the company's when it was given.
 */
@Injectable()
export class LegalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly legal: LegalVersionsProvider,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /** `GET /legal/status`: the caller's company at the app clock (`legalStatus` in shared holds the rules). */
  async status(): Promise<LegalStatus> {
    const current = await this.legal.current();
    const now = this.clock.now();
    if (current === null) return legalStatus(null, false, null, now, null);
    const db = this.prisma.db;
    const sub = await db.subscription.findFirst({
      select: { id: true, status: true, interval: true, trialEndsAt: true, periodStartsAt: true, earlierPeriodStarts: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true },
    });
    const covered = sub ? await coveredBeforeNotice(db, sub.id, new Date(Date.parse(current.termsNoticeFrom))) : null;
    return legalStatus(current, await companyAccepted(db, current.terms), sub, now, covered);
  }

  /**
   * `POST /company/terms-acceptance` (MANAGEMENT): the caller accepts the current versions for the company. 409
   * TERMS_NOT_PUBLISHED while none are published; 422 TERMS_NOT_ACCEPTED for any other version (the dialog was opened
   * before a newer one). Under the company lock (read-then-write on company-wide state, D-114), so concurrent
   * acceptances queue; each succeeds, overwrites its own user's columns and writes its own audit row. Answers the new
   * status.
   */
  async accept(input: TermsAcceptanceInput): Promise<LegalStatus> {
    const current = await this.legal.current();
    if (current === null) throw DomainException.conflict(ERROR_CODES.TERMS_NOT_PUBLISHED);
    if (input.termsVersion !== current.terms || input.privacyVersion !== current.privacy) {
      throw new DomainException(ERROR_CODES.TERMS_NOT_ACCEPTED, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    const userId = requireUserId();
    await this.entitlements.lockCompany();
    await this.prisma.db.user.update({
      where: { id: userId },
      data: { termsVersion: current.terms, privacyVersion: current.privacy, termsAcceptedAt: this.clock.now(), termsAcceptedCapacity: input.capacity },
      select: { id: true },
    });
    await this.audit.record({
      action: 'TERMS_ACCEPTED',
      entity: 'User',
      entityId: userId,
      after: { termsVersion: current.terms, privacyVersion: current.privacy, capacity: input.capacity, authorityConfirmed: true, via: 'click-through' },
    });
    return this.status();
  }
}

/** M17-l: some user of the tenant `db` is scoped to (deactivated or not) holds `termsVersion = terms`. */
export async function companyAccepted(db: TenantDb, terms: string): Promise<boolean> {
  return (await db.user.findFirst({ where: { termsVersion: terms }, select: { id: true } })) !== null;
}
