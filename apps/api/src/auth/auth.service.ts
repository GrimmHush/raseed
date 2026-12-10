import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  DAY_MS,
  type CurrencyValue,
  ERROR_CODES,
  PlanId,
  Role,
  TRIAL_DAYS,
  type ChangePasswordInput,
  type LoginInput,
  type RoleValue,
  type SignupInput,
} from '@raseed/shared';
import { randomUUID } from 'node:crypto';
import { AuditService, type AuditEntry } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenantOrNull, type TenantContext } from '../tenancy/tenant-context';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { PasswordService } from './password.service';
import { TokenService, type AccessPayload, type RefreshPayload } from './token.service';

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  /** `mustChangePassword` (M8 Task 9): a temporary password; every route but four answers PASSWORD_CHANGE_REQUIRED until it changes. */
  user: { id: string; name: string; role: RoleValue; locale: string; homeProjectId: string | null; mustChangePassword: boolean };
  /** `timezone` (D-024): the company zone the web dates the card in, as the API filters it. */
  company: { id: string; name: string; defaultLocale: string; timezone: string; currency: CurrencyValue };
}

/**
 * What the request knows that a pre-authentication service cannot read for itself:
 * there is no tenant context on signup or login, so the controller passes these in
 * for the audit row (HANDOVER section 13 requires `ip` on every row). Optional, so
 * a direct caller -- a unit test, or users.e2e-spec calling logout() -- still works.
 */
export interface AuthRequestMeta {
  ip?: string;
  requestId?: string;
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  private readonly logger = new Logger(AuthService.name);

  /**
   * Creates company + trial subscription + first MANAGEMENT user (HANDOVER section 8.1).
   *
   * prisma.unsafeCrossTenantAuth (the raseed_auth role, D-003) has FOUR call
   * sites in this file, each marked "cross-tenant call N of 4": signup's
   * transaction (1), login's lookup (2), and the two probes in assertContactFree
   * (3, 4). The probes are one helper (findTakenContact), also used after a
   * P2002. Everything else here uses runInTenant.
   *
   * This file is the ONLY place that name may be read: apps/api/.eslintrc.cjs
   * disables its `no-restricted-syntax` ban here and nowhere else, and the rule
   * matches the property name wherever it appears, so no amount of aliasing or
   * destructuring gets a fifth call site past `pnpm lint` in another file.
   * Adding one HERE still costs nothing but a reviewer's attention -- keep the
   * count in this comment honest.
   *
   * Call 1 of 4: no tenant context can exist before the company row does.
   * Because this client has no tenancy extension, companyId is passed explicitly
   * on each insert.
   */
  async signup(input: SignupInput, meta: AuthRequestMeta = {}): Promise<AuthResult> {
    // Hash BEFORE the contact pre-check. A taken address returns early, so if the
    // hash came after it, response time alone (~4 ms taken vs ~25 ms free) would
    // reveal whether an address is registered. Both arms must pay the same cost;
    // the wasted hash on a duplicate is the point.
    const passwordHash = await this.passwords.hash(input.password);

    // Emails and phones are globally unique, so a taken address may belong to
    // ANOTHER company. Both cases yield the same EMAIL_TAKEN / PHONE_TAKEN:
    // nothing here, or in translateUniqueViolation, may tell them apart.
    await this.assertContactFree(input.email, input.phone);

    // D-048: exact milliseconds from the injectable clock, so a test can move past the trial end.
    const trialEndsAt = new Date(this.clock.now().getTime() + TRIAL_DAYS * DAY_MS);
    // Signup implies a login on this device. The client sends no device id on
    // signup, so bind to a generated one; the row and the tokens must agree on
    // it, or the first refresh would read as a replaced session.
    const deviceId = `signup-${randomUUID()}`;
    const sessionVersion = 1;

    try {
      // cross-tenant call 1 of 4 (signup transaction; INSERT only).
      const { company, user } = await this.prisma.unsafeCrossTenantAuth.$transaction(async (tx) => {
        const company = await tx.company.create({
          data: { name: input.companyName, defaultLocale: input.locale },
        });
        await tx.subscription.create({
          data: {
            companyId: company.id,
            // Starts on BASIC: the trial grants full features, and the plan only
            // begins to bite at the first paid period (HANDOVER section 6).
            planId: PlanId.BASIC,
            interval: 'MONTHLY',
            status: 'TRIALING',
            trialEndsAt,
          },
        });
        const user = await tx.user.create({
          data: {
            companyId: company.id,
            // No project exists yet, so the first user has no home project.
            // See Q1 in docs/DECISIONS.md.
            homeProjectId: null,
            role: Role.MANAGEMENT,
            name: input.name,
            email: input.email ?? null,
            phone: input.phone ?? null,
            passwordHash,
            locale: input.locale,
            sessionVersion,
            activeDeviceId: deviceId,
            lastLoginAt: new Date(),
          },
        });
        return { company, user };
      });

      // D-009: the audit row is written AFTER the auth transaction, from a tenant
      // context opened as the company that now exists. One row covers the three
      // creates (company, subscription, first user); `after` carries the ids so
      // account creation is reconstructable from it. Best-effort -- see
      // auditAuthEvent.
      await this.auditAuthEvent(
        {
          companyId: company.id,
          userId: user.id,
          role: Role.MANAGEMENT,
          homeProjectId: null,
          deviceId,
          requestId: meta.requestId,
          ip: meta.ip,
        },
        {
          action: 'COMPANY_CREATED',
          entity: 'Company',
          entityId: company.id,
          after: {
            companyId: company.id,
            userId: user.id,
            role: Role.MANAGEMENT,
            planId: PlanId.BASIC,
            subscriptionStatus: 'TRIALING',
            trialEndsAt: trialEndsAt.toISOString(),
          },
        },
      );

      return this.issue(company, user, deviceId, sessionVersion);
    } catch (error) {
      throw await this.translateUniqueViolation(error, input);
    }
  }

  async login(input: LoginInput, meta: AuthRequestMeta = {}): Promise<AuthResult> {
    // cross-tenant call 2 of 4: the login form has no company selector, so the
    // account must be found across every tenant. This read is the only thing the
    // client does here; the write below is tenant-scoped.
    const isEmail = input.identifier.includes('@');
    const found = await this.prisma.unsafeCrossTenantAuth.user.findFirst({
      where: isEmail ? { email: input.identifier } : { phone: input.identifier },
      include: { company: true },
    });

    if (!found) {
      // Burn comparable CPU so a missing account is not detectable by timing.
      await this.passwords.dummyVerify(input.password);
      throw DomainException.unauthenticated(ERROR_CODES.INVALID_CREDENTIALS);
    }

    const ok = await this.passwords.verify(found.passwordHash, input.password);
    if (!ok) throw DomainException.unauthenticated(ERROR_CODES.INVALID_CREDENTIALS);

    // Checked after the password so an attacker cannot learn which accounts
    // exist but are deactivated.
    if (!found.active) throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);

    // Single active device: bumping sessionVersion invalidates every token
    // already issued, including the other device's (HANDOVER section 5). The
    // company is known now, so this is an ordinary tenant-scoped write.
    const updated = await this.prisma.runInTenant(
      {
        companyId: found.companyId,
        userId: found.id,
        role: found.role,
        homeProjectId: found.homeProjectId,
        deviceId: input.deviceId,
      },
      (db) =>
        db.user.update({
          where: { id: found.id },
          data: {
            sessionVersion: { increment: 1 },
            activeDeviceId: input.deviceId,
            lastLoginAt: new Date(),
          },
        }),
    );

    // D-009: a second, separate transaction. Folding this into the update above
    // would make the session bump and its audit row atomic, which is tempting and
    // wrong here: a failed INSERT aborts the enclosing Postgres transaction, so an
    // audit outage would become a login outage. Deliberately NOT atomic.
    await this.auditAuthEvent(
      {
        companyId: found.companyId,
        userId: found.id,
        role: found.role,
        homeProjectId: found.homeProjectId,
        deviceId: input.deviceId,
        requestId: meta.requestId,
        ip: meta.ip,
      },
      { action: 'USER_LOGGED_IN', entity: 'User', entityId: found.id },
    );

    return this.issue(found.company, updated, input.deviceId, updated.sessionVersion);
  }

  /**
   * Writes one audit row for an auth event in its own tenant transaction, after the
   * authentication write has committed. This is D-009's second design, chosen over
   * granting `raseed_auth` a scoped INSERT on `audit_logs`: giving the
   * pre-authentication role any write access to the audit trail is a worse trade
   * than a best-effort row, and D-003's whole argument is that this role's surface
   * stays minimal. The cost D-009 names is real -- a crash between the two loses the
   * row.
   *
   * DELIBERATELY SWALLOWS EVERY FAILURE. A user who cannot log in because an audit
   * insert failed is a worse outcome than a missing audit row, so this logs at error
   * level and returns. Do not "fix" this into a rethrow, and do not move the call
   * inside the transaction it follows: both turn an audit fault into an
   * authentication outage. It is covered by a unit test for exactly that reason.
   */
  private async auditAuthEvent(context: Omit<TenantContext, 'db'>, entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.runInTenant(context, () => this.audit.record(entry));
    } catch (error) {
      this.logger.error(
        `[${context.requestId ?? 'no-request-id'}] audit row ${entry.action} for company ${context.companyId} was not written`,
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
    }
  }

  /**
   * Mints a new access token from a refresh token. Deliberately does NOT bump
   * sessionVersion: that value is the single-device kill switch, and moving it
   * on every refresh would invalidate the caller's own cookie and make two
   * concurrent refreshes race each other out of a valid session.
   *
   * The company comes from the signed cookie, so this is an ordinary tenant
   * context rather than a use of the cross-tenant client.
   */
  async refresh(refreshToken: string | undefined): Promise<AuthResult> {
    if (!refreshToken) throw DomainException.unauthenticated();

    let payload: RefreshPayload;
    try {
      payload = this.tokens.verifyRefresh(refreshToken);
    } catch {
      // Expired, tampered, or an access token presented in the cookie.
      throw DomainException.unauthenticated();
    }
    // Shape check, not just presence: a validly signed token with a malformed cid
    // would otherwise reach Prisma and surface as a 500 instead of a 401.
    if (typeof payload.cid !== 'string' || !UUID_SHAPE.test(payload.cid)) {
      throw DomainException.unauthenticated();
    }

    const user = await this.prisma.runInTenant(
      { companyId: payload.cid, userId: payload.sub, role: null, homeProjectId: null },
      (db) => db.user.findFirst({ where: { id: payload.sub }, include: { company: true } }),
    );
    if (!user) throw DomainException.unauthenticated();
    if (!user.active) throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);

    // sessionVersion is the real check: any later login or logout moves it and
    // kills this cookie. The device comparison is only a consistency check --
    // both values were written by the same login, so it passes for any holder of
    // the cookie, and a request-supplied device id would not help since the id is
    // readable from the JWT. It is NOT a theft defence. Residual risk: a refresh
    // cookie exfiltrated from a device works from any device until the next login
    // or logout. Rotation with reuse detection is the follow-up (DECISIONS D-005).
    if (user.sessionVersion !== payload.sv || user.activeDeviceId !== payload.did) {
      throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
    }

    return this.issue(user.company, user, payload.did, user.sessionVersion);
  }

  /**
   * M8 Task 9 / R10: the signed-in user's own password change. Returns fresh tokens for the calling device
   * (the controller sets its refresh cookie); every other token dies with the sessionVersion bump.
   *
   * Runs as a @ManualTenantTransaction route, mirroring login: one tenant transaction verifies the session
   * (allowed while the password must change), compares the current password, and writes the hash, the
   * cleared flag and the sessionVersion increment together; the audit row follows in its own transaction
   * through the D-009 swallow path, so an audit fault never fails a change that has committed.
   */
  async changePassword(
    auth: AccessPayload,
    context: Omit<TenantContext, 'db'>,
    input: ChangePasswordInput,
  ): Promise<AuthResult> {
    // Hashed before the transaction: argon2 depends on nothing the transaction reads, and paying it on
    // both arms keeps a wrong current password from answering faster than a right one.
    const passwordHash = await this.passwords.hash(input.newPassword);

    const updated = await this.prisma.runInTenant(context, async (db) => {
      await TenantSessionCheck.verify(db, auth, undefined, { allowPasswordChangeRequired: true });
      const row = await db.user.findUniqueOrThrow({ where: { id: auth.sub }, select: { passwordHash: true } });
      if (!(await this.passwords.verify(row.passwordHash, input.currentPassword))) {
        throw DomainException.unauthenticated(ERROR_CODES.WRONG_CURRENT_PASSWORD);
      }
      // Conditional on the version verify just read: of two concurrent changes from one session, the
      // second finds the version moved and is SESSION_REPLACED instead of minting a second set of tokens.
      const { count } = await db.user.updateMany({
        where: { id: auth.sub, sessionVersion: auth.sv },
        data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 } },
      });
      if (count !== 1) throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
      return db.user.findUniqueOrThrow({ where: { id: auth.sub }, include: { company: true } });
    });

    // D-009: after the commit, best-effort. Never the password or the hash.
    await this.auditAuthEvent(context, { action: 'USER_PASSWORD_CHANGED', entity: 'User', entityId: auth.sub });

    return this.issue(updated.company, updated, auth.did, updated.sessionVersion);
  }

  /**
   * Clears the device binding. The old token still fails, because sessionVersion moves.
   * Audited (M0-RULINGS ruling 38): the row is written from inside whichever tenant
   * context actually exists, because AuditService reads currentTenant(). No role is
   * recorded: audit_logs has none, and on this path the context role is unresolved (null).
   */
  async logout(userId: string, companyId: string): Promise<void> {
    const clearAndAudit = async (db: NonNullable<ReturnType<typeof currentTenantOrNull>>['db']) => {
      await db.user.update({
        where: { id: userId },
        data: { sessionVersion: { increment: 1 }, activeDeviceId: null },
      });
      await this.audit.record({ action: 'USER_LOGGED_OUT', entity: 'User', entityId: userId });
    };

    // Inside a request the interceptor has already opened this company's
    // transaction; reuse it rather than holding a second pooled connection.
    const existing = currentTenantOrNull();
    if (existing && existing.companyId === companyId) {
      await clearAndAudit(existing.db);
      return;
    }
    await this.prisma.runInTenant({ companyId, userId, role: null, homeProjectId: null }, clearAndAudit);
  }

  /**
   * A third distinct pre-authentication operation: a cross-tenant existence
   * probe, deliberately answered with one plain code whichever company holds the
   * address (see signup).
   */
  private async assertContactFree(email?: string, phone?: string): Promise<void> {
    const taken = await this.findTakenContact(email, phone);
    if (taken === 'email') throw DomainException.conflict(ERROR_CODES.EMAIL_TAKEN);
    if (taken === 'phone') throw DomainException.conflict(ERROR_CODES.PHONE_TAKEN);
  }

  /** Both reads here are cross-tenant calls 3 and 4. Email is checked first. */
  private async findTakenContact(email?: string, phone?: string): Promise<'email' | 'phone' | null> {
    // cross-tenant call 3 of 4: email existence probe.
    if (email && (await this.prisma.unsafeCrossTenantAuth.user.findFirst({ where: { email }, select: { id: true } }))) {
      return 'email';
    }
    // cross-tenant call 4 of 4: phone existence probe.
    if (phone && (await this.prisma.unsafeCrossTenantAuth.user.findFirst({ where: { phone }, select: { id: true } }))) {
      return 'phone';
    }
    return null;
  }

  /**
   * Two concurrent signups pass the pre-check and race; the unique index
   * decides. The unique index spans all tenants, so this maps to the same plain
   * code whichever company holds the address.
   *
   * meta.target is NOT relied on. Postgres withholds the "Key (col)=(val) already
   * exists" DETAIL line from roles RLS applies to, and Prisma derives target from
   * that line, so for every role this application connects as, target is null
   * (DECISIONS D-004). It is read first only because an RLS-exempt caller would
   * carry it. Otherwise the field comes from the input, re-probing when both an
   * email and a phone were supplied.
   */
  private async translateUniqueViolation(error: unknown, input: SignupInput): Promise<unknown> {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
      return error;
    }
    const taken = (code: typeof ERROR_CODES.EMAIL_TAKEN | typeof ERROR_CODES.PHONE_TAKEN) =>
      DomainException.conflict(code);

    const rawTarget = error.meta?.['target'];
    const target = Array.isArray(rawTarget) ? rawTarget.join(',') : typeof rawTarget === 'string' ? rawTarget : '';
    if (target.includes('email')) return taken(ERROR_CODES.EMAIL_TAKEN);
    if (target.includes('phone')) return taken(ERROR_CODES.PHONE_TAKEN);

    const { email, phone } = input;
    if (email && !phone) return taken(ERROR_CODES.EMAIL_TAKEN);
    if (phone && !email) return taken(ERROR_CODES.PHONE_TAKEN);
    if (email && phone) {
      try {
        const hit = await this.findTakenContact(email, phone);
        if (hit === 'phone') return taken(ERROR_CODES.PHONE_TAKEN);
      } catch {
        // Inconclusive probe: fall through to the default below.
      }
      return taken(ERROR_CODES.EMAIL_TAKEN);
    }
    return error;
  }

  private issue(
    company: { id: string; name: string; defaultLocale: string; timezone: string; currency: string },
    user: { id: string; name: string; role: RoleValue; locale: string; homeProjectId: string | null; mustChangePassword: boolean },
    deviceId: string,
    sessionVersion: number,
  ): AuthResult {
    const accessToken = this.tokens.signAccess({
      sub: user.id,
      cid: company.id,
      role: user.role,
      hpid: user.homeProjectId,
      sv: sessionVersion,
      did: deviceId,
    });
    const refreshToken = this.tokens.signRefresh({
      sub: user.id,
      cid: company.id,
      sv: sessionVersion,
      did: deviceId,
    });

    return {
      accessToken,
      refreshToken,
      // passwordHash is never in this object, so it cannot leak by serialisation.
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        locale: user.locale,
        homeProjectId: user.homeProjectId,
        mustChangePassword: user.mustChangePassword,
      },
      company: { id: company.id, name: company.name, defaultLocale: company.defaultLocale, timezone: company.timezone, currency: company.currency as CurrencyValue },
    };
  }
}
