import { Injectable } from '@nestjs/common';
import { bannerWindow, resolveSubscription } from '@raseed/shared';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { BillingNoticesService, NOTICE_RETRY_MS } from '../billing/billing-notices.service';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import type { JobCallState, JobCompanyResult, JobRunner } from './job-runner';

/** T3: the companies told of a new version: those still customers at the run (effective status). */
const TOLD = new Set(['ACTIVE', 'TRIALING', 'GRACE']);

/**
 * `POST /jobs/terms-notice` (M17 O2; M17c T3, C4): the email that announces a new Terms of Service version.
 *
 * Dormant while no version is published (no `terms_versions` row, C3), and outside the latest version's banner window
 * (`[publishedAt, effectiveAt + 14 days)`, `bannerWindow`): `prepare` then hands every company nothing to do, and no
 * row is read or written. Inside it, per company inside its tenant transaction (`JobsController`, system context, RLS;
 * JOBS_SKIP_COMPANY_IDS passed over by the controller), it RESERVES one `billing_notices` row, kind TERMS_CHANGE keyed
 * by the version (`capDay` null: exempt from the daily cap, as PRICE_CHANGE is), when the company:
 * - is ACTIVE, TRIALING or GRACE (effective status; a scheduled cancel not yet in effect is still ACTIVE, still told);
 *   READ_ONLY, CANCELLED and a company with no subscription row are not;
 * - did not sign up on that version (no SIGNUP `terms_acceptances` row for it: its owner ticked the box for it).
 * It also picks up its own TERMS_CHANGE row for the version reserved over NOTICE_RETRY_MS ago and still unsent (no
 * provider, or every send failed); the billing sweep never retries this kind. The emails go out from `afterCommit`
 * (`BillingNoticesService.deliver`: `termsChangeEmail`, a `terms_email_sends` row per manager with the send result and
 * the provider's message id; a row of a version no longer the latest is left unsent) to the company's active MANAGEMENT
 * users with an email, each in their own language. Findings are always 0.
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

  /** The Terms version to announce on this call, or null: nothing published, or outside its banner window. */
  async prepare(): Promise<JobCallState> {
    const latest = await this.legal.latest();
    const open = latest !== null && bannerWindow(latest, this.clock.now()).open;
    return { terms: open ? latest.version : null };
  }

  async runCompany(companyId: string, state: JobCallState): Promise<JobCompanyResult> {
    const terms = typeof state['terms'] === 'string' ? state['terms'] : null;
    if (terms === null) return { findings: 0 };
    const db = this.prisma.db;
    const now = this.clock.now();
    const sub = await db.subscription.findFirst({
      select: { status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true },
    });
    if (!sub || !TOLD.has(resolveSubscription(sub, now).status)) return { findings: 0 };
    if (await db.termsAcceptance.findFirst({ where: { version: terms, method: 'SIGNUP' }, select: { id: true } })) return { findings: 0 };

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
