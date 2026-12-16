import { Injectable } from '@nestjs/common';
import { resolveSubscription } from '@raseed/shared';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { BillingNoticesService, NOTICE_RETRY_MS } from '../billing/billing-notices.service';
import { Clock } from '../common/clock';
import { companyAccepted } from '../legal/legal.service';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import type { JobCallState, JobCompanyResult, JobRunner } from './job-runner';

/**
 * `POST /jobs/terms-notice` (M17, O2, M17-l, D-147): the email that announces a new Terms of Service version.
 *
 * Dormant while `LegalVersionsProvider.current()` is null (no `terms_versions` row, M17c C3), and before the version's
 * `termsNoticeFrom`: `prepare` then hands every company nothing to do, and no row is read or written. From then on,
 * per company inside its tenant transaction (`JobsController`, system context, RLS; JOBS_SKIP_COMPANY_IDS passed over
 * by the controller), it RESERVES one `billing_notices` row, kind TERMS_CHANGE keyed by the Terms version (`capDay`
 * null: exempt from the daily cap, as PRICE_CHANGE is), unless the company:
 * - already accepted that version (M17-l: some user holds `termsVersion` = it; a company that signed up on it); or
 * - is CANCELLED (effective status). One with a scheduled cancel that has not taken effect is still told.
 * It also picks up its own TERMS_CHANGE row for the current version reserved over NOTICE_RETRY_MS ago and still
 * unsent (no provider, or every send failed); the billing sweep never retries this kind. The emails go out from
 * `afterCommit` (`BillingNoticesService.deliver`, which builds `termsChangeEmail` with the company's effective day and
 * leaves a row of a version no longer published unsent) to the company's active MANAGEMENT users with an email, each in
 * their own language. Findings are always 0.
 */
@Injectable()
export class TermsNoticeJob implements JobRunner {
  readonly name = 'terms-notice' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly legal: LegalVersionsProvider,
    private readonly notices: BillingNoticesService,
  ) {}

  /** The Terms version to announce on this call, or null: nothing published, or its notice window not yet open. */
  async prepare(): Promise<JobCallState> {
    const current = await this.legal.current();
    const open = current !== null && this.clock.now().getTime() >= Date.parse(current.termsNoticeFrom);
    return { terms: open ? current.terms : null };
  }

  async runCompany(companyId: string, state: JobCallState): Promise<JobCompanyResult> {
    const terms = typeof state['terms'] === 'string' ? state['terms'] : null;
    if (terms === null) return { findings: 0 };
    const db = this.prisma.db;
    const now = this.clock.now();
    const sub = await db.subscription.findFirst({
      select: { status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true },
    });
    if (sub && resolveSubscription(sub, now).status === 'CANCELLED') return { findings: 0 };
    if (await companyAccepted(db, terms)) return { findings: 0 };

    const ids: string[] = [];
    const id = await this.notices.reserve({ kind: 'TERMS_CHANGE', key: terms, capDay: null });
    if (id) ids.push(id);
    const stale = await db.billingNotice.findMany({
      where: { kind: 'TERMS_CHANGE', key: terms, sentAt: null, reservedAt: { lte: new Date(now.getTime() - NOTICE_RETRY_MS) }, id: { notIn: ids } },
      select: { id: true },
    });
    // Two overlapping runs can both pick up the same stale row and send it twice: raseed_app may update only `sentAt`
    // and `recipients`, so a retry cannot be claimed. The billing sweep's accepted pattern (D-125, THREAT-MODEL §9);
    // fresh reservations are exactly-once.
    ids.push(...stale.map((n) => n.id));
    const { requestId } = currentTenant();
    return {
      findings: 0,
      ...(ids.length > 0 ? { afterCommit: async () => void (await this.notices.deliver(companyId, ids, requestId)) } : {}),
    };
  }
}
