import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  dayInZone,
  ERROR_CODES,
  exportAllowed,
  PaymentMethod,
  pageSize,
  PLATFORM_TOKEN_TTL_SECONDS,
  ProjectStatus,
  resolveSubscription,
  type PageQuery,
  type PlatformAdmin,
  type PlatformAuditAction,
  type PlatformAuditList,
  type PlatformAuditQuery,
  type PlatformCompanyCountryInput,
  type PlatformCompanyList,
  type PlatformCompanyPage,
  type PlatformCompanyRow,
  type PlatformLoginInput,
  type PlatformLoginResult,
  type PlatformMfaEnrollConfirmInput,
  type PlatformMfaEnrollConfirmResult,
  type PlatformMfaEnrollStartInput,
  type PlatformMfaEnrollStartResult,
  type PlatformMfaVerifyInput,
  type PlatformMfaVerifyResult,
  type PlatformSession,
  type PlatformManualPaymentInput,
  type PlatformMetrics,
  type PlatformMetricsQuery,
  type PlatformPaymentResolved,
  type PlatformResolvePaymentInput,
  type PlatformSetupFeeInput,
} from '@raseed/shared';
import { AuditService, decodeCursor, encodeCursor } from '../audit/audit.service';
import { AccountLockService, isFirstLockout } from '../auth/account-lock.service';
import { PasswordService } from '../auth/password.service';
import { BillingNoticesService } from '../billing/billing-notices.service';
import { BillingService, toInvoice } from '../billing/billing.service';
import { SubscriptionService, type CurrentSubscription } from '../billing/subscription.service';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { systemTenantContext } from '../tenancy/tenant-context';
import { paddleCompanyView } from '../billing/paddle-view';
import { FullExportService } from './full-export.service';
import { computeMetrics, firstRowWeek } from './platform-metrics';
import { decryptSecret, encryptSecret } from '../common/mfa/mfa-crypto';
import { generateRecoveryCodes, hashRecoveryCode } from '../common/mfa/recovery-codes';
import { base32Encode, generateSecret, otpauthUri, verifyTotp } from '../common/mfa/totp';
import {
  PlatformDirectoryService,
  type DirectoryAdminMfa,
  type DirectoryCompany,
  type DirectoryPaymentEvent,
  type PlatformAuditInput,
  type UnappliedResolution,
} from './platform-directory.service';
import { PlatformTokenService, type PlatformMfaStage } from './platform-token.service';

/** D-053: the full export's transaction timeout. It holds one pooled connection for at most this long. */
export const FULL_EXPORT_TIMEOUT_MS = 120_000;

/** How far ahead of the server's clock a manual payment's `paidAt` may be: a typo guard with room for clock skew. */
export const PAID_AT_FUTURE_ALLOWANCE_MS = 5 * 60_000;

/**
 * The first key of the two-int advisory lock that serialises resolving one unapplied payment (M16 Task 2), keyed by
 * hashtext(paymentId). 4043 is the import commit, 4044 a sync command, 4046 a provider event.
 */
export const RESOLVE_LOCK_CLASS = 4_047;

/**
 * Who acts, from where and on which request: every platform write names the admin in its tenant audit row, and
 * every action writes a platform_audit_logs row with the ip (M10 Task 5).
 */
export interface PlatformActor {
  admin: PlatformAdmin;
  requestId?: string;
  ip?: string;
}

function unavailable(status: string, reason: string): DomainException {
  return DomainException.conflict(ERROR_CODES.BILLING_ACTION_UNAVAILABLE, { status, reason });
}

/**
 * D-053: the platform-admin console. Two kinds of work, kept apart (Ruling P-7):
 *
 * - **Finding tenants** -- the company list, sign-in, webhook events -- goes through PlatformDirectoryService,
 *   the only reader of the cross-tenant platform client (D-055).
 * - **Anything inside one tenant** -- the company detail, a manual payment, a setup fee, the export and its
 *   reset -- runs in `runInTenant(systemTenantContext(companyId, requestId))`, as the app role under the
 *   ordinary RLS policies. Writes audit with `actorId` null (no company user acted) and `after.platformAdminId`.
 *
 * Platform routes are `@Public()` to the tenant guard, so the tenant interceptor opens no transaction for them;
 * each method here opens its own.
 */
@Injectable()
export class PlatformService {
  private readonly logger = new Logger(PlatformService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly directory: PlatformDirectoryService,
    private readonly passwords: PasswordService,
    private readonly tokens: PlatformTokenService,
    private readonly billing: BillingService,
    private readonly subscriptions: SubscriptionService,
    private readonly audit: AuditService,
    private readonly fullExport: FullExportService,
    private readonly accountLock: AccountLockService,
    private readonly notices: BillingNoticesService,
  ) {}

  // ---------------------------------------------------------------- sign-in

  /**
   * `POST /platform/auth/login`: argon2 against platform_admins. Never a full token (M10 gap 7): a five-minute MFA
   * token for the second step, `MFA_REQUIRED` for an enrolled admin, `MFA_ENROLL_REQUIRED` otherwise (Ruling M10-b).
   */
  async login(input: PlatformLoginInput, meta: RequestMeta = {}): Promise<PlatformLoginResult> {
    const admin = await this.directory.findAdmin({ email: input.email });
    // M10-d / R6: the per-account limit, reserved before any verify as in tenant login, under the platform
    // scope (MFA guesses share the key).
    const lockKey = this.accountLock.keyFor('platform', admin?.id ?? null, input.email);
    await this.reserveAttempt(lockKey, admin?.id ?? null, meta);
    // M10 Task 5 (Ruling M10-g): a failed sign-in is audited with the admin id when the email matched one, else
    // null, and never the typed email. A refusal by the lock above (429) is not a sign-in attempt: only the one that
    // trips the lock writes a row, PLATFORM_SIGN_IN_LOCKED (D-109).
    const failed = (platformAdminId: string | null, reason: string) =>
      this.trail('PLATFORM_SIGN_IN_FAILED', { platformAdminId, ...meta, details: { reason } });
    if (!admin) {
      // Comparable CPU, so a missing account is not detectable by timing (as tenant login).
      await this.passwords.dummyVerify(input.password);
      await failed(null, ERROR_CODES.INVALID_CREDENTIALS);
      throw DomainException.unauthenticated(ERROR_CODES.INVALID_CREDENTIALS);
    }
    if (!(await this.passwords.verify(admin.passwordHash, input.password))) {
      await failed(admin.id, ERROR_CODES.INVALID_CREDENTIALS);
      throw DomainException.unauthenticated(ERROR_CODES.INVALID_CREDENTIALS);
    }
    // After the password, so a guess cannot learn which admins exist but are deactivated. The reserved attempt stays counted (R6).
    if (!admin.active) {
      await failed(admin.id, ERROR_CODES.ACCOUNT_INACTIVE);
      throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);
    }
    // Ruling R10: the password alone no longer ends the sign-in, so its success does NOT give the reserved attempt
    // back. The budget is cleared only when a full token is issued, so password and code guesses share it.
    const stage: PlatformMfaStage = admin.totpEnabledAt ? 'verify' : 'enroll';
    // No `ip` (M20, D-188, as D-063 foresaw): log lines go to Better Stack too. A completed sign-in and every failure keep
    // the address in their platform audit rows; a correct password abandoned at the MFA step now leaves none.
    // scripts/staging-up.sh's advisory TRUST_PROXY probe read it here; it now reports "skipped".
    this.logger.log({ msg: 'platform admin password accepted', platformAdminId: admin.id, stage, requestId: meta.requestId });
    return {
      status: stage === 'verify' ? 'MFA_REQUIRED' : 'MFA_ENROLL_REQUIRED',
      mfaToken: this.tokens.signMfa({ sub: admin.id, sv: admin.sessionVersion, stage }),
    };
  }

  /**
   * `POST /platform/auth/mfa/enroll/start`: a fresh secret, stored encrypted as the pending enrolment (replacing any
   * earlier one), returned once for the authenticator. Refused once the admin has enrolled (one-shot enrolment).
   */
  async enrollStart(input: PlatformMfaEnrollStartInput): Promise<PlatformMfaEnrollStartResult> {
    const key = mfaKey();
    const admin = await this.mfaAdmin(input.mfaToken, 'enroll');
    const secret = generateSecret();
    if (!(await this.directory.setPendingTotp(admin.id, admin.sessionVersion, encryptSecret(secret, key)))) throw mfaTokenInvalid();
    const b32 = base32Encode(secret);
    return { otpauthUri: otpauthUri(b32, admin.email), secret: b32 };
  }

  /**
   * `POST /platform/auth/mfa/enroll/confirm`: the first code, checked against the pending secret. On success the
   * secret is promoted, ten recovery codes are issued (shown this once), `sessionVersion` is bumped so every
   * outstanding MFA token dies, and a full token is issued with the new version.
   */
  async enrollConfirm(input: PlatformMfaEnrollConfirmInput, meta: RequestMeta = {}): Promise<PlatformMfaEnrollConfirmResult> {
    const key = mfaKey();
    const admin = await this.mfaAdmin(input.mfaToken, 'enroll');
    const lockKey = this.accountLock.keyFor('platform', admin.id, '');
    await this.reserveAttempt(lockKey, admin.id, meta);
    const pending = admin.totpPendingEnc;
    const result = pending ? verifyTotp(decryptSecret(pending, key), input.code, this.clock.now().getTime(), null) : null;
    if (!pending || !result?.ok) {
      await this.mfaFailed(admin.id, 'enroll', meta);
      throw DomainException.unauthenticated(ERROR_CODES.MFA_INVALID_CODE);
    }
    const { codes, hashes } = generateRecoveryCodes();
    const confirmed = await this.directory.confirmTotp({
      id: admin.id,
      sessionVersion: admin.sessionVersion,
      pendingEnc: pending,
      step: result.step,
      recoveryCodeHashes: hashes,
      at: this.clock.now(),
    });
    // Lost a race: a parallel confirm, a new enrol/start, a reset or a deactivation. The reserved attempt stays counted.
    if (!confirmed) throw mfaTokenInvalid();
    await this.accountLock.clear(lockKey);
    await this.trail('PLATFORM_MFA_ENROLLED', { platformAdminId: admin.id, ...meta });
    return { ...(await this.issueSession(admin, admin.sessionVersion + 1, meta)), recoveryCodes: codes };
  }

  /**
   * `POST /platform/auth/mfa/verify`: a code from the authenticator, or one recovery code. Each is spent by one
   * conditional UPDATE that must touch exactly one row, so a replayed code, or the loser of two parallel requests
   * with the same code, is refused (Review Focus 1).
   */
  async verifyMfa(input: PlatformMfaVerifyInput, meta: RequestMeta = {}): Promise<PlatformMfaVerifyResult> {
    const key = mfaKey();
    const admin = await this.mfaAdmin(input.mfaToken, 'verify');
    const lockKey = this.accountLock.keyFor('platform', admin.id, '');
    await this.reserveAttempt(lockKey, admin.id, meta);
    let ok = false;
    let remaining: number | undefined;
    if (input.code !== undefined) {
      const result = admin.totpSecretEnc
        ? verifyTotp(decryptSecret(admin.totpSecretEnc, key), input.code, this.clock.now().getTime(), admin.totpLastStep)
        : null;
      ok = result?.ok === true && (await this.directory.claimTotpStep(admin.id, result.step));
    } else if (input.recoveryCode !== undefined) {
      const left = await this.directory.spendRecoveryCode(admin.id, hashRecoveryCode(input.recoveryCode));
      ok = left !== null;
      if (left !== null) remaining = left;
    }
    if (!ok) {
      await this.mfaFailed(admin.id, input.code !== undefined ? 'totp' : 'recovery', meta);
      throw DomainException.unauthenticated(ERROR_CODES.MFA_INVALID_CODE);
    }
    await this.accountLock.clear(lockKey);
    if (remaining !== undefined) {
      await this.trail('PLATFORM_RECOVERY_CODE_USED', { platformAdminId: admin.id, ...meta, details: { remaining } });
    }
    const session = await this.issueSession(admin, admin.sessionVersion, meta);
    return remaining === undefined ? session : { ...session, recoveryCodesRemaining: remaining };
  }

  /** The admin behind an MFA token: valid signature, audience and expiry, the expected stage, active, same `sessionVersion`. */
  private async mfaAdmin(token: string, stage: PlatformMfaStage): Promise<DirectoryAdminMfa> {
    let claims: { sub: string; sv: number; stage: PlatformMfaStage };
    try {
      claims = this.tokens.verifyMfa(token);
    } catch {
      throw mfaTokenInvalid();
    }
    if (claims.stage !== stage) throw mfaTokenInvalid();
    const admin = await this.directory.findAdminMfa(claims.sub);
    if (!admin || !admin.active || admin.sessionVersion !== claims.sv) throw mfaTokenInvalid();
    // One-shot enrolment: an enrolled admin's enrol-stage token is dead; an unenrolled admin cannot verify.
    if ((stage === 'enroll') !== (admin.totpEnabledAt === null)) throw mfaTokenInvalid();
    return admin;
  }

  /**
   * M10-d / R6: one attempt from the platform scope's budget, reserved before any verify. D-109 (amends D-087): the
   * one refusal per window that trips the lock writes PLATFORM_SIGN_IN_LOCKED, with the admin id when the email
   * matched one, else null (never the typed email), awaited like every other platform sign-in row, for a known and
   * an unknown email alike. Later refusals in the window write nothing.
   */
  private async reserveAttempt(lockKey: string, platformAdminId: string | null, meta: RequestMeta): Promise<void> {
    try {
      await this.accountLock.reserveAttempt(lockKey);
    } catch (error) {
      if (isFirstLockout(error)) await this.trail('PLATFORM_SIGN_IN_LOCKED', { platformAdminId, ...meta });
      throw error;
    }
  }

  /** A wrong, replayed or already-spent code. Never the code itself in the row or the log. */
  private mfaFailed(platformAdminId: string, method: 'enroll' | 'totp' | 'recovery', meta: RequestMeta): Promise<void> {
    return this.trail('PLATFORM_MFA_FAILED', { platformAdminId, ...meta, details: { method } });
  }

  /** The one-hour platform token, issued only once both factors have passed. */
  private async issueSession(admin: DirectoryAdminMfa, sessionVersion: number, meta: RequestMeta): Promise<PlatformSession> {
    this.logger.log({ msg: 'platform admin signed in', platformAdminId: admin.id, requestId: meta.requestId });
    await this.trail('PLATFORM_SIGNED_IN', { platformAdminId: admin.id, ...meta });
    return {
      accessToken: this.tokens.sign({ sub: admin.id, sv: sessionVersion }),
      expiresIn: PLATFORM_TOKEN_TTL_SECONDS,
      admin: { id: admin.id, email: admin.email, name: admin.name },
    };
  }

  // ---------------------------------------------------------------- reads

  /**
   * `GET /platform/companies`: every company, its status RESOLVED at the Clock (D-048), never written through.
   * With `limit` or `cursor` (M15 Task 13, D-129) it is one keyset page of the same order plus `nextCursor`; with
   * neither, every company and no `nextCursor` key, as before.
   */
  async listCompanies(query: PageQuery = {}): Promise<PlatformCompanyList | PlatformCompanyPage> {
    const size = pageSize(query);
    if (size === null) return { companies: await this.companyRows(await this.directory.listCompanies()) };
    const after = query.cursor === undefined ? null : decodeCursor(query.cursor);
    const found = await this.directory.listCompanies({ page: { after, take: size + 1 } });
    const page = found.slice(0, size);
    const last = page[page.length - 1];
    return {
      companies: await this.companyRows(page),
      nextCursor: found.length > page.length && last ? encodeCursor({ at: last.createdAt, id: last.id }) : null,
    };
  }

  /** The listing rows, with the open invoice totals of these companies only. */
  private async companyRows(companies: DirectoryCompany[]): Promise<PlatformCompanyRow[]> {
    const totals = await this.directory.openInvoiceTotals(companies.map((c) => c.id));
    const now = this.clock.now();
    return companies.map((c) => companyRow(c, totals.get(c.id) ?? 0, now));
  }

  /** `GET /platform/companies/:id`: the row, plus invoices, payments, counts (in the tenant) and its webhook events. */
  async getCompany(companyId: string, actor: PlatformActor) {
    const company = await this.companyOr404(companyId);
    const inTenant = await this.prisma.runInTenant(systemTenantContext(companyId, actor.requestId), async (db) => {
      const invoices = await db.invoice.findMany({ orderBy: [{ number: 'desc' }] });
      const payments = await db.payment.findMany({ orderBy: [{ paidAt: 'desc' }, { id: 'asc' }] });
      const unapplied = payments.length
        ? await db.auditLog.findMany({
            where: { action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: { in: payments.map((p) => p.id) } },
            select: { entityId: true, after: true },
          })
        : [];
      const reasons = new Map(unapplied.map((a) => [a.entityId, String((a.after as { reason?: unknown } | null)?.reason ?? 'UNKNOWN')]));
      // M17c (C8): the refunds recorded against each payment (billing:refund), summed.
      const refunds = payments.length ? await db.paymentRefund.groupBy({ by: ['paymentId'], _sum: { amountKes: true } }) : [];
      const refunded = new Map(refunds.map((r) => [r.paymentId, r._sum.amountKes ?? 0]));
      const attempts = await db.paymentAttempt.findMany({ select: { providerRef: true } });
      const projects = await db.project.findMany({ select: { status: true, extraSeats: true } });
      const users = await db.user.findMany({ select: { active: true } });
      const plan = company.subscription ? await db.plan.findUnique({ where: { id: company.subscription.planId } }) : null;
      const active = projects.filter((p) => p.status === ProjectStatus.ACTIVE);
      return {
        invoices: invoices.map(toInvoice),
        payments: payments.map((p) => ({
          id: p.id,
          invoiceId: p.invoiceId,
          amountKes: p.amountKes,
          method: p.method,
          provider: p.provider,
          providerRef: p.providerRef,
          paidAt: p.paidAt,
          recordedById: p.recordedById,
          platformAdminId: p.platformAdminId,
          note: p.note,
          applied: !reasons.has(p.id),
          unappliedReason: reasons.get(p.id) ?? null,
          refundedKes: refunded.get(p.id) ?? 0,
        })),
        refs: attempts.map((a) => a.providerRef),
        paddle: await paddleCompanyView(db),
        counts: {
          projects: projects.length,
          activeProjects: active.length,
          users: users.length,
          activeUsers: users.filter((u) => u.active).length,
          seatCapacity: plan ? active.reduce((sum, p) => sum + plan.seatsPerProject + p.extraSeats, 0) : 0,
        },
      };
    });
    const resolutions = inTenant.payments.some((p) => !p.applied) ? await this.directory.listUnappliedResolutions(companyId) : new Map<string, UnappliedResolution>();
    const events = await this.directory.listEvents({ references: inTenant.refs });
    const totals = await this.directory.openInvoiceTotals([companyId]);
    this.logger.log({ msg: 'platform company viewed', platformAdminId: actor.admin.id, companyId, requestId: actor.requestId });
    await this.trail('COMPANY_VIEWED', byActor(actor, companyId));
    return {
      company: companyRow(company, totals.get(companyId) ?? 0, this.clock.now()),
      invoices: inTenant.invoices,
      payments: inTenant.payments.map((p) => {
        const resolved = resolutions.get(p.id);
        return { ...p, resolvedAt: resolved ? resolved.at.toISOString() : null, resolvedNote: resolved?.note ?? null };
      }),
      paymentEvents: events.map(eventView),
      paddle: inTenant.paddle,
      counts: inTenant.counts,
    };
  }

  /**
   * `GET /platform/metrics` (M18 Task 8; owner answer O1; rulings M18-a, M18-b and M18-c; D-172): the last `weeks` weeks of
   * signups, activation, trial to paid, activity, MRR and cancel reasons, read as raseed_platform from the T7 rollups,
   * `companies`, PAID SUBSCRIPTION `invoices` and `plan_prices`, and computed by `computeMetrics`. JOBS_SKIP_COMPANY_IDS
   * (the synthetic tenant) is left out of every number. Aggregate only, so viewing it writes no platform audit row
   * (unlike COMPANY_VIEWED). Definitions: docs/analytics-events.md.
   */
  async metrics(query: PlatformMetricsQuery): Promise<PlatformMetrics> {
    const now = this.clock.now();
    // One after another: five short reads on the platform client, no transaction.
    const companies = await this.directory.listMetricsCompanies();
    const milestones = await this.directory.listMetricsMilestones();
    const paid = await this.directory.listPaidSubscriptionCompanies();
    const rows = await this.directory.listActivityWeeks(firstRowWeek(now, query.weeks));
    const prices = await this.directory.listPlanPrices();
    return computeMetrics({
      now,
      weeks: query.weeks,
      skip: new Set(getEnv().JOBS_SKIP_COMPANY_IDS),
      companies,
      milestones,
      paidCompanyIds: new Set(paid),
      rows,
      prices,
    });
  }

  /**
   * `GET /platform/payment-events/unmatched`: webhook events whose reference matched no payment attempt. They
   * have no company by definition (D-052 step 3), so they are a platform-wide list, not part of a company's detail.
   */
  async unmatchedEvents() {
    return { events: (await this.directory.listEvents({ outcome: 'UNMATCHED' })).map(eventView) };
  }

  // ---------------------------------------------------------------- writes (each in the tenant, system context)

  /**
   * `POST /platform/companies/:id/payments`: a manual payment through `applyPayment` (D-050). UNAPPLIED is a
   * normal answer (the payment is kept and the transaction commits). An invoice of another company is not
   * visible in this tenant: 404, nothing recorded.
   */
  async recordPayment(companyId: string, input: PlatformManualPaymentInput, actor: PlatformActor) {
    const paidAt = this.paidAtOrRefuse(input.paidAt);
    await this.companyOr404(companyId);
    // M17-n: one retry on a deadlock. The transaction has no outside effect; the trail and the receipt come after it.
    const result = await this.prisma.runInTenant(
      systemTenantContext(companyId, actor.requestId),
      () =>
        // applyPayment takes its own locks (subscription row, then company); nothing here takes one first.
        this.billing.applyPayment(input.invoiceId, {
          amountKes: input.amountKes,
          method: input.method,
          providerRef: input.reference,
          paidAt,
          recordedById: null,
          platformAdminId: actor.admin.id,
          note: input.note ?? null,
        }),
      { retryOnDeadlock: 1 },
    );
    if (result.outcome === 'DUPLICATE') {
      // Only a provider event can be a duplicate; a manual payment carries none.
      throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'manual payment reported DUPLICATE' });
    }
    this.logger.log({ msg: 'platform manual payment', platformAdminId: actor.admin.id, companyId, outcome: result.outcome, requestId: actor.requestId });
    await this.trail('PAYMENT_RECORDED', {
      ...byActor(actor, companyId),
      details: {
        invoiceId: result.invoiceId,
        paymentId: result.paymentId,
        amountKes: input.amountKes,
        method: input.method,
        outcome: result.outcome,
        ...(result.outcome === 'UNAPPLIED' ? { reason: result.reason } : {}),
      },
    });
    // C20 (D-125): the receipt, after the commit and the platform trail (fix round 1); never throws (a lost send is
    // retried by the billing sweep).
    if (result.outcome === 'APPLIED') await this.notices.sendReceipt(companyId, result.paymentId, actor.requestId);
    return result;
  }

  /** A `paidAt` more than `PAID_AT_FUTURE_ALLOWANCE_MS` ahead of the server's clock is a typo: 422 on paidAt. */
  private paidAtOrRefuse(value: string): Date {
    const paidAt = new Date(value);
    if (paidAt.getTime() > this.clock.now().getTime() + PAID_AT_FUTURE_ALLOWANCE_MS) {
      // The bound needs the server's Clock, so it is checked here rather than in the zod schema.
      throw new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, { fields: [{ path: 'paidAt', code: 'custom' }] });
    }
    return paidAt;
  }

  /** `POST /platform/companies/:id/setup-fee`: a PAID `SETUP_FEE` invoice with its payment (D-050, D-053). */
  async recordSetupFee(companyId: string, input: PlatformSetupFeeInput, actor: PlatformActor) {
    // M2 (final review): the same typo guard as a manual payment.
    const paidAt = this.paidAtOrRefuse(input.paidAt);
    await this.companyOr404(companyId);
    // M17-n: one retry on a deadlock. The transaction has no outside effect; the trail and the receipt come after it.
    const invoice = await this.prisma.runInTenant(
      systemTenantContext(companyId, actor.requestId),
      () =>
        this.billing.recordSetupFee({
          amountKes: input.amountKes,
          withMigration: input.withMigration,
          method: input.method ?? PaymentMethod.BANK_TRANSFER,
          reference: input.reference,
          paidAt,
          platformAdminId: actor.admin.id,
        }),
      { retryOnDeadlock: 1 },
    );
    await this.trail('SETUP_FEE_RECORDED', {
      ...byActor(actor, companyId),
      details: { invoiceId: invoice.id, amountKes: input.amountKes, withMigration: input.withMigration },
    });
    // C20 (D-125): a setup fee is a payment too; its receipt after the commit and the trail (fix round 1).
    await this.notices.sendInvoiceReceipt(companyId, invoice.id, actor.requestId);
    return invoice;
  }

  /**
   * `POST /platform/companies/:id/export` (D-053, M6-l): the lapsed company's one full export (READ_ONLY or CANCELLED, M17-f).
   *
   * In ONE tenant transaction (system context, 120 s): resolve the subscription; refuse unless `exportAllowed` (READ_ONLY or CANCELLED)
   * (`BILLING_ACTION_UNAVAILABLE NOT_CANCELLED`), not yet used (`EXPORT_ALREADY_USED`) and requested
   * (`EXPORT_NOT_REQUESTED`); set `exportUsed` by compare-and-set on "not used and still requested" (a concurrent
   * export waits on the row lock and then finds it set: EXPORT_ALREADY_USED; a renewal committed since the read has
   * cleared the request: EXPORT_NOT_REQUESTED, final review M4); audit `EXPORT_FULFILLED`; build the workbook. A failed build rolls the flag back. The
   * bytes are sent after the commit, so a served workbook always has its flag; a download lost on the admin's
   * side is what the reset is for.
   */
  async exportCompany(companyId: string, actor: PlatformActor): Promise<{ file: Buffer; fileName: string }> {
    const company = await this.companyOr404(companyId);
    const { file, zone } = await this.prisma.runInTenant(
      systemTenantContext(companyId, actor.requestId),
      async (db) => {
        const sub = await this.currentOrFail();
        if (!exportAllowed(sub.status)) throw unavailable(sub.status, 'NOT_CANCELLED');
        if (sub.exportUsed) throw DomainException.conflict(ERROR_CODES.EXPORT_ALREADY_USED);
        if (!sub.exportRequestedAt) throw DomainException.conflict(ERROR_CODES.EXPORT_NOT_REQUESTED);
        // Final review M4: still requested too. A renewal committed since the read nulls exportRequestedAt (and the
        // company is ACTIVE again), so it must not be left with exportUsed set.
        const { count } = await db.subscription.updateMany({
          where: { id: sub.id, exportUsed: false, exportRequestedAt: { not: null } },
          data: { exportUsed: true },
        });
        if (count !== 1) {
          // Lost the compare-and-set: a concurrent export spent it (ALREADY_USED), or a renewal withdrew the request.
          const now = await db.subscription.findUnique({ where: { id: sub.id }, select: { exportUsed: true } });
          throw DomainException.conflict(now?.exportUsed ? ERROR_CODES.EXPORT_ALREADY_USED : ERROR_CODES.EXPORT_NOT_REQUESTED);
        }
        await this.audit.record({
          action: 'EXPORT_FULFILLED',
          entity: 'Subscription',
          entityId: sub.id,
          actorId: null,
          before: { exportUsed: false },
          after: { exportUsed: true, exportRequestedAt: sub.exportRequestedAt.toISOString(), platformAdminId: actor.admin.id },
        });
        const zoneRow = await db.company.findFirst({ select: { timezone: true } });
        return { file: await this.fullExport.build(), zone: zoneRow?.timezone ?? 'Africa/Nairobi' };
      },
      { timeoutMs: FULL_EXPORT_TIMEOUT_MS },
    );
    this.logger.log({ msg: 'platform full export served', platformAdminId: actor.admin.id, companyId, bytes: file.length, requestId: actor.requestId });
    await this.trail('EXPORT_SERVED', { ...byActor(actor, companyId), details: { bytes: file.length } });
    return { file, fileName: `raseed-export-${company.id.slice(0, 8)}-${dayInZone(this.clock.now(), zone)}.xlsx` };
  }

  /**
   * `POST /platform/companies/:id/export/reset` (M6-l, Ruling P-5): a READ_ONLY or CANCELLED company whose export was used
   * gets it back (a download the admin lost). Compare-and-set `exportUsed` true -> false; audit `EXPORT_RESET`.
   */
  async resetExport(companyId: string, actor: PlatformActor): Promise<PlatformCompanyRow> {
    await this.companyOr404(companyId);
    await this.prisma.runInTenant(systemTenantContext(companyId, actor.requestId), async (db) => {
      const sub = await this.currentOrFail();
      if (!exportAllowed(sub.status)) throw unavailable(sub.status, 'NOT_CANCELLED');
      const { count } = await db.subscription.updateMany({ where: { id: sub.id, exportUsed: true }, data: { exportUsed: false } });
      if (count !== 1) throw unavailable(sub.status, 'EXPORT_NOT_USED');
      await this.audit.record({
        action: 'EXPORT_RESET',
        entity: 'Subscription',
        entityId: sub.id,
        actorId: null,
        before: { exportUsed: true },
        after: { exportUsed: false, platformAdminId: actor.admin.id },
      });
    });
    await this.trail('EXPORT_RESET', byActor(actor, companyId));
    const company = await this.companyOr404(companyId);
    const totals = await this.directory.openInvoiceTotals([companyId]);
    return companyRow(company, totals.get(companyId) ?? 0, this.clock.now());
  }

  /**
   * `PUT /platform/companies/:id/country` (M15, C18, D-123): set or clear a company's country, which decides whether
   * its pay form offers M-Pesa. Written in the company's tenant transaction as the app role (system context: the
   * platform role holds no UPDATE on companies); the platform audit row `PLATFORM_COMPANY_COUNTRY_SET` names the
   * old and the new value, after the commit. Setting the value it already has still answers 200 and is audited.
   */
  async setCompanyCountry(companyId: string, input: PlatformCompanyCountryInput, actor: PlatformActor): Promise<PlatformCompanyRow> {
    await this.companyOr404(companyId);
    const before = await this.prisma.runInTenant(systemTenantContext(companyId, actor.requestId), async (db) => {
      const row = await db.company.findFirst({ select: { country: true } });
      await db.company.update({ where: { id: companyId }, data: { country: input.country } });
      return row?.country ?? null;
    });
    this.logger.log({ msg: 'platform company country set', platformAdminId: actor.admin.id, companyId, requestId: actor.requestId });
    await this.trail('PLATFORM_COMPANY_COUNTRY_SET', { ...byActor(actor, companyId), details: { from: before, to: input.country } });
    const company = await this.companyOr404(companyId);
    const totals = await this.directory.openInvoiceTotals([companyId]);
    return companyRow(company, totals.get(companyId) ?? 0, this.clock.now());
  }

  /**
   * `POST /platform/payments/:id/resolve` (M16 Task 2, M15 ruling 36): marks an unapplied payment dealt with (refunded,
   * or settled by hand), so the Paystack reconciliation stops counting or listing it. The payment row is not touched
   * (payments are insert-only); the marker is a `PAYMENT_UNAPPLIED_RESOLVED` platform audit row `{ paymentId,
   * invoiceId, note }`, and "resolved" means such a row exists.
   *
   * The payment's company is found across tenants (the route carries only the payment id; 404 when none). In that
   * company's tenant transaction (system context): a transaction-scoped advisory lock on the payment (class
   * RESOLVE_LOCK_CLASS), so two resolves of one payment run one after the other; the payment's `PAYMENT_UNAPPLIED` row
   * (an applied payment has nothing to resolve: 404, as an unknown one); then, still under the lock, the marker is read
   * (409 PAYMENT_ALREADY_RESOLVED when there is one) and written on the platform connection. Unlike the other trail
   * rows, the marker is written while the lock is held and is not best-effort: a failed write fails the request.
   */
  async resolvePayment(paymentId: string, input: PlatformResolvePaymentInput, actor: PlatformActor): Promise<PlatformPaymentResolved> {
    const companyId = await this.directory.findPaymentCompany(paymentId);
    if (!companyId) throw DomainException.notFound('payment');
    const resolvedAt = await this.prisma.runInTenant(systemTenantContext(companyId, actor.requestId), async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(${RESOLVE_LOCK_CLASS}::int, hashtext(${paymentId}))`;
      const payment = await db.payment.findFirst({ where: { id: paymentId }, select: { invoiceId: true } });
      const unapplied = await db.auditLog.findFirst({ where: { action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: paymentId }, select: { id: true } });
      if (!payment || !unapplied) throw DomainException.notFound('payment');
      // Read on the platform connection, which sees a marker another resolve committed before it released the lock.
      if ((await this.directory.listUnappliedResolutions(companyId, [paymentId])).size > 0) {
        throw DomainException.conflict(ERROR_CODES.PAYMENT_ALREADY_RESOLVED, { paymentId });
      }
      return this.directory.recordUnappliedResolution({
        platformAdminId: actor.admin.id,
        companyId,
        paymentId,
        invoiceId: payment.invoiceId,
        note: input.note,
        ip: actor.ip,
        requestId: actor.requestId,
      });
    });
    this.logger.log({ msg: 'platform unapplied payment resolved', platformAdminId: actor.admin.id, companyId, paymentId, requestId: actor.requestId });
    return { paymentId, companyId, resolvedAt: resolvedAt.toISOString() };
  }

  // ---------------------------------------------------------------- the platform audit trail (M10 Task 5)

  /**
   * `GET /platform/audit`: the platform realm's sign-ins and actions, newest first, with each admin's and
   * company's name. A company that no longer exists keeps its id with a null name.
   */
  async listAudit(query: PlatformAuditQuery): Promise<PlatformAuditList> {
    const page = await this.directory.listPlatformAudit(query);
    const companyIds = [...new Set(page.items.map((r) => r.companyId).filter((id): id is string => id !== null))];
    const names = new Map((await this.directory.listCompanies({ ids: companyIds })).map((c) => [c.id, c.name]));
    return {
      items: page.items.map((r) => ({
        id: r.id,
        at: r.at.toISOString(),
        action: r.action,
        admin: r.admin,
        companyId: r.companyId,
        companyName: r.companyId ? (names.get(r.companyId) ?? null) : null,
        details: isRecord(r.details) ? r.details : null,
        ip: r.ip,
        requestId: r.requestId,
      })),
      nextCursor: page.nextCursor,
    };
  }

  /**
   * One platform_audit_logs row, written AFTER the action has committed (so a refused or rolled-back action writes
   * none) and best-effort: the directory logs a failed write and never throws (D-009). The action is a positional
   * argument, so the tenant audit-label scanner (web locales/auditActions.test.ts) does not read these platform
   * codes as tenant `action:` values; their labels live in the web's platform.json.
   */
  private trail(action: PlatformAuditAction, entry: Omit<PlatformAuditInput, 'action'>): Promise<void> {
    return this.directory.recordPlatformAudit({ ...entry, action });
  }

  // ---------------------------------------------------------------- helpers

  private async companyOr404(companyId: string): Promise<DirectoryCompany> {
    const [company] = await this.directory.listCompanies({ id: companyId });
    if (!company) throw DomainException.notFound('company');
    return company;
  }

  private async currentOrFail(): Promise<CurrentSubscription> {
    const sub = await this.subscriptions.current();
    if (!sub) throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'company has no subscription' });
    return sub;
  }
}

/** Where a request came from, for the log and the platform audit row. */
type RequestMeta = { ip?: string; requestId?: string };

function mfaTokenInvalid(): DomainException {
  return DomainException.unauthenticated(ERROR_CODES.MFA_TOKEN_INVALID);
}

/**
 * PLATFORM_MFA_KEY, decoded. Required at boot in production (env.ts); elsewhere, when it is absent or not 32 bytes,
 * every MFA operation refuses with INTERNAL rather than storing a secret it could not read back (Ruling R3).
 */
function mfaKey(): Buffer {
  const raw = getEnv().PLATFORM_MFA_KEY;
  const key = raw ? Buffer.from(raw, 'base64') : null;
  if (!key || key.length !== 32) {
    throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'PLATFORM_MFA_KEY is not set' });
  }
  return key;
}

/** The audit fields every console action shares: the admin, the company, where from and which request. */
function byActor(actor: PlatformActor, companyId: string): Omit<PlatformAuditInput, 'action'> {
  return { platformAdminId: actor.admin.id, companyId, ip: actor.ip, requestId: actor.requestId };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The listing row: the stored subscription resolved at `now` (D-048), with nothing written. */
function companyRow(c: DirectoryCompany, openInvoiceTotalKes: number, now: Date): PlatformCompanyRow {
  const s = c.subscription;
  const resolved = s ? resolveSubscription(s, now) : null;
  const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
  return {
    id: c.id,
    name: c.name,
    createdAt: c.createdAt.toISOString(),
    status: resolved?.status ?? null,
    planId: (s?.planId ?? null) as PlatformCompanyRow['planId'],
    interval: s?.interval ?? null,
    trialEndsAt: iso(s?.trialEndsAt),
    periodEndsAt: iso(s?.periodEndsAt),
    graceEndsAt: iso(resolved?.graceEndsAt),
    daysLeft: resolved?.daysLeft ?? null,
    cancelledAt: iso(s?.cancelledAt),
    cancelsAt: iso(s?.cancelsAt),
    openInvoiceTotalKes,
    exportRequestedAt: iso(s?.exportRequestedAt),
    exportUsed: s?.exportUsed ?? false,
    country: c.country,
  };
}

function eventView(e: DirectoryPaymentEvent) {
  return { provider: e.provider, eventId: e.eventId, reference: e.reference, outcome: e.outcome, receivedAt: e.receivedAt.toISOString() };
}
