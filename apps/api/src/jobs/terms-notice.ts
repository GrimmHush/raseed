import { Injectable } from '@nestjs/common';
import { resolveSubscription } from '@raseed/shared';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { BillingNoticesService } from '../billing/billing-notices.service';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import type { JobCallState, JobCompanyResult, JobRunner } from './job-runner';

/** T3: the companies told of a new version: those still customers at the run (effective status). */
const TOLD = new Set(['ACTIVE', 'TRIALING', 'GRACE']);

/**
 * `POST /jobs/terms-notice` (M17 O2; M17c T3, C4; controller ruling c1, review M5): the email that announces a new Terms
 * of Service version, per manager.
 *
 * Dormant while no version is published (no `terms_versions` row, C3), while no email provider is configured, and
 * outside `[publishedAt, effectiveAt)` of the latest version: `prepare` then hands every company nothing to do, and no
 * row is read or written. Inside it, each run, per company inside its tenant transaction (`JobsController`, system
 * context, RLS; JOBS_SKIP_COMPANY_IDS passed over by the controller), when the company:
 * - is ACTIVE, TRIALING or GRACE (effective status; a scheduled cancel not yet in effect is still ACTIVE, still told);
 *   READ_ONLY, CANCELLED and a company with no subscription row are not;
 * - did not sign up on that version (no SIGNUP `terms_acceptances` row for it: its owner ticked the box for it),
 * it reserves (or finds) its one `billing_notices` row, kind TERMS_CHANGE keyed by the version (`capDay` null: exempt
 * from the daily cap), and claims the managers to email (`BillingNoticesService.claimTermsSends`): every active
 * MANAGEMENT user with an email who has no `terms_email_sends` row for the version (a manager added after the first send
 * included), and every one whose send FAILED (or stayed PENDING an hour with no message id), retried at most
 * TERMS_SEND_MAX_RETRIES times, at least an hour apart. The emails go out from `afterCommit` (`deliverTerms`), each in
 * the manager's language; each send is stamped SENT with the provider's message id, or FAILED. Findings are always 0.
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

  /** The Terms version to announce on this call, or null: nothing published, no provider, or outside [publishedAt, effectiveAt). */
  async prepare(): Promise<JobCallState> {
    if (!this.notices.canSend()) return { terms: null };
    const latest = await this.legal.latestMeta();
    const now = this.clock.now().getTime();
    const open = latest !== null && latest.publishedAt.getTime() <= now && now < latest.effectiveAt.getTime();
    return { terms: open ? latest.version : null };
  }

  async runCompany(companyId: string, state: JobCallState): Promise<JobCompanyResult> {
    const terms = typeof state['terms'] === 'string' ? state['terms'] : null;
    if (terms === null) return { findings: 0 };
    const db = this.prisma.db;
    const sub = await db.subscription.findFirst({
      select: { status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true },
    });
    if (!sub || !TOLD.has(resolveSubscription(sub, this.clock.now()).status)) return { findings: 0 };
    if (await db.termsAcceptance.findFirst({ where: { version: terms, method: 'SIGNUP' }, select: { id: true } })) return { findings: 0 };

    const noticeId =
      (await this.notices.reserve({ kind: 'TERMS_CHANGE', key: terms, capDay: null })) ??
      (await db.billingNotice.findFirst({ where: { kind: 'TERMS_CHANGE', key: terms }, select: { id: true } }))?.id;
    if (!noticeId) return { findings: 0 };
    const recipients = await this.notices.claimTermsSends(noticeId, terms);
    const { requestId } = currentTenant();
    return {
      findings: 0,
      ...(recipients.length > 0 ? { afterCommit: () => this.notices.deliverTerms(companyId, noticeId, terms, recipients, requestId) } : {}),
    };
  }
}
