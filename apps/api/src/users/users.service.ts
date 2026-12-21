import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  Role,
  type CreateUserInput,
  type RoleValue,
  type UpdateUserInput,
} from '@raseed/shared';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { AccountLockService } from '../auth/account-lock.service';
import { AuthService, emailChangeErrorClass, type AuthRequestMeta } from '../auth/auth.service';
import { isDisposableEmail } from '../auth/disposable-email';
import { PasswordService } from '../auth/password.service';
import type { AccessPayload } from '../auth/token.service';
import { DomainException } from '../common/errors/domain.exception';
import { safeTrace } from '../common/errors/safe-error';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant, requireUserId, type TenantContext } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { TenantSessionCheck, type SubscriptionGate } from '../tenancy/tenant-session-check';
import { deIdentifiedAmong, isDeIdentified } from './de-identified';

/** Never selects passwordHash, sessionVersion or activeDeviceId: nothing here may reach a response. */
const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  homeProjectId: true,
  locale: true,
  active: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

/**
 * O6 (D-109): the last sign-in's device id, device label and IP, added to the list for a MANAGEMENT caller only.
 * A STORES_MANAGER reads the same list without them (the keys are absent, not null); `lastLoginAt` stays for both.
 * M14 (D-110): `mfaEnrolled` likewise, for MANAGEMENT only (the reset is theirs).
 */
const LAST_SIGN_IN_SELECT = {
  ...USER_SELECT,
  lastLoginDeviceId: true,
  lastLoginDevice: true,
  lastLoginIp: true,
  // M14 (D-110): reported as `mfaEnrolled`, so the "Reset two-step sign-in" action shows only for enrolled users.
  mfaEnabled: true,
} satisfies Prisma.UserSelect;

/** No O/0, I/l/1: a manager reads this aloud or types it on a phone. 54 symbols. */
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PASSWORD_LENGTH = 16;

/** A @ManualTenantTransaction route's session (reset-password, and PATCH since M16 Task 5): the service opens the transaction itself. */
export interface ResetPasswordSession {
  partial: Omit<TenantContext, 'db'>;
  auth: AccessPayload;
  gate: SubscriptionGate;
}

/** What PATCH /users/:id answers. */
export interface UserChangeResult {
  user: Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;
  reauthRequired: boolean;
}

/** Uniform over the alphabet: bytes at or above the largest multiple of its size are discarded (no modulo bias). */
export function generateTemporaryPassword(): string {
  const limit = 256 - (256 % PASSWORD_ALPHABET.length);
  let out = '';
  while (out.length < PASSWORD_LENGTH) {
    for (const byte of randomBytes(PASSWORD_LENGTH * 2)) {
      if (byte >= limit) continue;
      out += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
      if (out.length === PASSWORD_LENGTH) break;
    }
  }
  return out;
}

/**
 * User management (HANDOVER sections 4, 5, 13). Every mutation runs inside the request's
 * tenant transaction, through this.prisma.db: this module never touches prisma.unsafeCrossTenantAuth.
 *
 * Users homed in an ARCHIVED project are deliberately NOT blocked (section 5.6: an archived
 * project keeps its data read-only; its people do not disappear). They authenticate and read
 * normally, every mutating endpoint already refuses them through the archived check, and
 * MANAGEMENT may move them to an active project, subject to that project's seat limit.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly entitlements: EntitlementsService,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly accountLock: AccountLockService,
    private readonly auth: AuthService,
  ) {}

  private readonly logger = new Logger(UsersService.name);

  /**
   * `seats` is for `projectId` when given, else the caller's own home project, else null.
   * It feeds the "2 of 3 used" counter (section 8.13) only; it takes no lock and decides nothing.
   */
  async list(projectId?: string) {
    const where = projectId ? { homeProjectId: projectId } : {};
    const orderBy = { createdAt: 'asc' as const };
    const rows =
      currentTenant().role === Role.MANAGEMENT
        ? (await this.prisma.db.user.findMany({ where, select: LAST_SIGN_IN_SELECT, orderBy })).map(({ mfaEnabled, ...user }) => ({
            ...user,
            mfaEnrolled: mfaEnabled,
          }))
        : await this.prisma.db.user.findMany({ where, select: USER_SELECT, orderBy });
    // M17 (M17-i): `deIdentified`, so the Users screen hides what the API refuses on such a row. One query for the page.
    const erased = await deIdentifiedAmong(this.prisma.db, currentTenant().companyId, rows.map((u) => u.id));
    const users = rows.map((u) => ({ ...u, deIdentified: erased.has(u.id) }));
    const seatProject = projectId ?? currentTenant().homeProjectId;
    return { users, seats: seatProject ? await this.entitlements.seatUsage(seatProject) : null };
  }

  /**
   * Returns the temporary password once. It is never stored in clear, logged or audited.
   *
   * M27 (D-198): `invite` is the invite email's send, for the controller to run after the commit (`AfterCommitEffect`),
   * or null; it never reaches the response.
   *
   * M17 (M17-h, D-146 item 5): the new user starts in the creating manager's stored language (`users.locale`, which the
   * language toggle writes), read in this tenant transaction, unless the request names one. The column default `'ar'`
   * stays for signup, seeds and imports. It also decides the language of the user's first emails.
   */
  async create(input: CreateUserInput) {
    // Hash BEFORE taking the lock: argon2 is ~25 ms and depends on nothing the lock protects,
    // so doing it inside would serialise every concurrent creation in the company behind it.
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.passwords.hash(temporaryPassword);

    // Assert BEFORE inserting: the assertion takes the company row lock.
    await this.entitlements.assertCanAddSeat(input.homeProjectId);

    // Email and phone are globally unique, so a collision may be with ANOTHER company and
    // must read the same either way. meta.target is null for this role (D-004), and a failed
    // statement aborts the transaction so nothing can be probed afterwards. So the field is
    // pinned by the statement itself: insert with one contact, then attach the other.
    const first = input.email ? 'email' : 'phone';
    const locale =
      input.locale ??
      (await this.prisma.db.user.findFirst({ where: { id: requireUserId() }, select: { locale: true } }))?.locale;
    let user;
    try {
      user = await this.prisma.db.user.create({
        data: tenantCreate<Prisma.UserUncheckedCreateInput>({
          homeProjectId: input.homeProjectId,
          role: input.role,
          name: input.name,
          ...(first === 'email' ? { email: input.email } : { phone: input.phone }),
          passwordHash,
          // M8 Task 9: a temporary password, changed at first sign-in before anything else.
          mustChangePassword: true,
          ...(locale ? { locale } : {}),
        }),
        select: USER_SELECT,
      });
    } catch (error) {
      throw this.translateUniqueViolation(error, first);
    }
    if (first === 'email' && input.phone) {
      try {
        user = await this.prisma.db.user.update({
          where: { id: user.id },
          data: { phone: input.phone },
          select: USER_SELECT,
        });
      } catch (error) {
        throw this.translateUniqueViolation(error, 'phone');
      }
    }

    // M27 (D-198, plan rulings 7 and 8): a user with an email is sent a set-password link once this transaction has
    // committed; one without keeps only the temporary password, as before. The link is written in this transaction.
    const invite = user.email
      ? await this.auth.prepareInvite(this.prisma.db, { id: user.id, companyId: currentTenant().companyId, email: user.email, locale: user.locale })
      : null;

    // The audit row carries what was granted, never the password, the hash or the link (plan ruling 9: `invited`).
    await this.audit.record({
      action: 'USER_CREATED',
      entity: 'User',
      entityId: user.id,
      after: { name: user.name, role: user.role, homeProjectId: user.homeProjectId, invited: invite !== null },
    });
    return { user, temporaryPassword, invited: invite !== null, invite };
  }

  /**
   * PATCH /users/:id, a @ManualTenantTransaction route since M16 Task 5: the change commits in this transaction, and
   * only then do the emails of an email change go out (a change that rolls back must mail nothing), as reset-password
   * and the MFA reset send after theirs.
   *
   * M17 (M17-k, carry E3): the change has committed by then, so a fault building or handing over the mails (a template
   * that throws) is logged, by its error class only (M16-i: a message may quote an address), and the saved change is
   * still answered 200.
   */
  async update(id: string, input: UpdateUserInput, session: ResetPasswordSession): Promise<UserChangeResult> {
    // M17-n: one retry on a deadlock (the company lock, then the user row). The transaction has no outside effect: the
    // emails are a closure the committed run returns, sent below, once.
    const { result, mail } = await this.prisma.runInTenant(
      session.partial,
      async (db) => {
        await TenantSessionCheck.verify(db, session.auth, session.gate);
        return this.apply(id, input, db);
      },
      { retryOnDeadlock: 1 },
    );
    try {
      mail?.({ requestId: session.partial.requestId, ip: session.partial.ip });
    } catch (error) {
      this.logger.error(
        `[${session.partial.requestId ?? 'no-request-id'}] the email-change emails for user ${result.user.id} were not sent`,
        emailChangeErrorClass(error),
      );
    }
    return result;
  }

  /**
   * The change itself, in the transaction that is open (the request's, for deactivate and reactivate; update's own
   * for PATCH). `reauthRequired` is true when the role or home project changed: the interceptor
   * revalidates both claims against the row on every request, so the user's next call is
   * UNAUTHENTICATED until they refresh (which re-reads the row) or log in again. M17 (M17-k, carry E2): an email
   * change too, which moves `sessionVersion`: the user is signed out everywhere and signs in again.
   *
   * M17 (M17-i): on a de-identified user (`isDeIdentified`), an email, phone, name or `active: true` in the request is
   * USER_DE_IDENTIFIED (409) before anything is decided or written; a role, home project or language change, and a
   * deactivation, stay allowed.
   *
   * M16 Task 5 (audit-15 L25, Ruling M16-h): `email` and `phone` correct ANOTHER user's contact. Unique across every
   * company, so a collision is the same plain EMAIL_TAKEN / PHONE_TAKEN as create's, pinned by one contact per
   * statement. An email change clears `emailVerifiedAt`, spends the user's reset links (they went to the old mailbox)
   * and its verification links, and returns `mail`: a fresh link to the new address and a notice to the old one, for
   * the caller to send after its commit. The audit names the contact fields, never their values. The address is
   * not keyed like a signup's (D-095: staff are not keyed; `companies.signupEmailKey` never changes), but a
   * throwaway domain is refused as at signup.
   */
  private async apply(
    id: string,
    input: UpdateUserInput,
    db: TenantContext['db'],
  ): Promise<{ result: UserChangeResult; mail: ((meta: AuthRequestMeta) => void) | null }> {
    // Lock first, read after: every decision below (is the user active, which project, how
    // full) comes from rows read while the company lock is held.
    await this.entitlements.lockCompany();
    const actorId = requireUserId();
    const before = await this.find(id);
    // Before the seat and project checks, so a full project does not answer SEAT_LIMIT instead. On the row id.
    const revives = input.email !== undefined || input.phone !== undefined || input.name !== undefined || input.active === true;
    if (revives) await this.assertNotDeIdentified(before.id);
    const emailChanged = input.email !== undefined && input.email !== before.email;
    const phoneChanged = input.phone !== undefined && input.phone !== before.phone;

    const role = input.role ?? (before.role as RoleValue);
    const homeProjectId = input.homeProjectId ?? before.homeProjectId;
    const active = input.active ?? before.active;
    const roleChanged = role !== before.role;
    const homeChanged = homeProjectId !== before.homeProjectId;

    // Locking yourself out of the only account that can undo it is not a change to offer.
    // Compared on the ROW id, never the path param: z.string().uuid() accepts any case and Postgres matches
    // uuids case-insensitively, so a re-cased own id would otherwise slip past (Task 9 review, r1).
    // M16 Task 5: one's own sign-in contact too. This route asks for no password, so a stolen session could
    // otherwise point the account at its own mailbox and take it over through forgot-password (Ruling M16-h: a
    // manager corrects ANOTHER user's contact).
    if (before.id === actorId && (roleChanged || !active || emailChanged || phoneChanged)) {
      throw DomainException.forbidden({ reason: 'SELF_CHANGE' });
    }
    // D-095, the signup's own check: about the domain, not about an account, so it reveals nothing.
    if (emailChanged && isDisposableEmail(input.email!)) {
      throw new DomainException(ERROR_CODES.DISPOSABLE_EMAIL, HttpStatus.BAD_REQUEST);
    }
    // At least one active MANAGEMENT must survive (HANDOVER section 4: only MANAGEMENT can manage
    // users, billing and settings, and nothing in the product can restore one). Counted under
    // the company lock, so two managers demoting or deactivating each other cannot both pass.
    const losesManagement = before.role === Role.MANAGEMENT && before.active && (role !== Role.MANAGEMENT || !active);
    if (losesManagement) {
      const remaining = await this.prisma.db.user.count({ where: { role: Role.MANAGEMENT, active: true } });
      if (remaining <= 1) throw DomainException.forbidden({ reason: 'LAST_MANAGEMENT' });
    }
    // Every user consumes a seat in exactly one project, company-wide roles included (Q1, D-015).
    // A null home project is unreachable by construction: createUserSchema makes it mandatory and
    // updateUserSchema is optional, not nullable. The one null that can exist is a row created before
    // any project did (the founder); it may be renamed, but a role change must name a home project.
    // Do not restore a company-wide exception here as a fix: it would mint free MANAGEMENT seats.
    if (roleChanged && homeProjectId === null) {
      throw new DomainException(ERROR_CODES.HOME_PROJECT_REQUIRED, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    if (homeChanged && homeProjectId !== null) await this.access.assertWritable(homeProjectId);
    // A seat is taken when an active user newly lands in a project: reactivated, or moved.
    // Staying put in the same project takes (and vacates) nothing.
    if (active && homeProjectId !== null && (!before.active || homeChanged)) {
      await this.entitlements.assertCanAddSeat(homeProjectId);
    }

    const data: Prisma.UserUncheckedUpdateInput = {};
    const was: Record<string, unknown> = {};
    const now: Record<string, unknown> = {};
    const change = (key: 'name' | 'role' | 'homeProjectId' | 'locale', value: string | null | undefined) => {
      if (value === undefined || value === before[key]) return;
      Object.assign(data, { [key]: value });
      was[key] = before[key];
      now[key] = value;
    };
    change('name', input.name);
    change('role', role);
    change('homeProjectId', homeProjectId);
    change('locale', input.locale);
    const activeChanged = active !== before.active;
    if (activeChanged) data.active = active;

    if (Object.keys(data).length === 0 && !emailChanged && !phoneChanged) {
      return { result: { user: before, reauthRequired: false }, mail: null };
    }

    let user = before;
    if (Object.keys(data).length > 0) {
      user = await this.prisma.db.user.update({ where: { id: before.id }, data, select: USER_SELECT });
    }
    // One contact per statement, as create: the unique index then names the field, whichever company holds it.
    if (emailChanged) {
      try {
        user = await this.prisma.db.user.update({
          where: { id: before.id },
          // M17 (carry E2): the old address's sessions end with it.
          data: { email: input.email, emailVerifiedAt: null, sessionVersion: { increment: 1 } },
          select: USER_SELECT,
        });
      } catch (error) {
        throw this.translateUniqueViolation(error, 'email');
      }
    }
    if (phoneChanged) {
      try {
        user = await this.prisma.db.user.update({ where: { id: before.id }, data: { phone: input.phone }, select: USER_SELECT });
      } catch (error) {
        throw this.translateUniqueViolation(error, 'phone');
      }
    }
    // Final review I1: deactivating kills any outstanding reset link, so a reactivation within its 30
    // minutes does not bring it back. After the user row update, the lock order forgot and reset use.
    // M16 Task 5: so does an email change: the links went to the old mailbox.
    if ((activeChanged && !active) || emailChanged) await this.voidResetLinks(before.id);
    // Ruling M16-h: the contact fields by name only. Neither address (nor number) is written, before or after.
    const contactChanged = [...(emailChanged ? ['email'] : []), ...(phoneChanged ? ['phone'] : [])];
    if (Object.keys(now).length > 0 || contactChanged.length > 0) {
      await this.audit.record({
        action: 'USER_UPDATED',
        entity: 'User',
        entityId: before.id,
        ...(Object.keys(was).length > 0 ? { before: was as Prisma.InputJsonObject } : {}),
        after: { ...now, ...(contactChanged.length > 0 ? { contactChanged } : {}) } as Prisma.InputJsonObject,
      });
    }
    if (activeChanged) {
      await this.audit.record({
        action: active ? 'USER_REACTIVATED' : 'USER_DEACTIVATED',
        entity: 'User',
        entityId: before.id,
        before: { active: before.active },
        after: { active },
      });
    }
    const mail = emailChanged
      ? await this.auth.prepareEmailChangeMail(db, {
          id: user.id,
          companyId: currentTenant().companyId,
          locale: user.locale,
          active: user.active,
          email: user.email!,
          oldEmail: before.email,
        })
      : null;
    return { result: { user, reauthRequired: roleChanged || homeChanged || emailChanged }, mail };
  }

  /**
   * M8 Task 9 (R8): MANAGEMENT gives a user a new temporary password, for one who forgot theirs (a phone-only
   * user has no email to reset through). Returned once, never stored in clear, logged or audited. The user is
   * signed out everywhere (sessionVersion) and must change it at the next sign-in. Not for oneself: a manager
   * changes their own password through POST /auth/change-password. An inactive user may be reset; they still
   * cannot sign in until reactivated.
   *
   * A @ManualTenantTransaction route (M10 final review I2): the reset commits in this service's own
   * transaction, and only then is the user's failed-login count cleared (D-086), best-effort as AuthService
   * does, so a locked-out user can sign in with the temporary password at once.
   */
  async resetPassword(id: string, session: ResetPasswordSession): Promise<{ temporaryPassword: string }> {
    // Hashed before the transaction: argon2 depends on nothing the transaction reads.
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await this.passwords.hash(temporaryPassword);
    const userId = await this.prisma.runInTenant(session.partial, async (db) => {
      await TenantSessionCheck.verify(db, session.auth, session.gate);
      // The row first, then the self-check on its canonical id: the path param may be a re-cased uuid that
      // Postgres still matches (Task 9 review, r1). A foreign or unknown id is NOT_FOUND before anything else.
      const target = await this.find(id);
      if (target.id === requireUserId()) throw DomainException.conflict(ERROR_CODES.CANNOT_RESET_OWN_PASSWORD);
      // M17 (M17-i): a temporary password would bring a de-identified account back.
      await this.assertNotDeIdentified(target.id);
      await db.user.update({
        where: { id: target.id },
        data: { passwordHash, mustChangePassword: true, sessionVersion: { increment: 1 } },
        select: { id: true },
      });
      // Final review I1: an older reset link must not quietly undo the reset the manager just made.
      await this.voidResetLinks(target.id);
      await this.audit.record({ action: 'USER_PASSWORD_RESET', entity: 'User', entityId: target.id });
      return target.id;
    });
    await this.clearAccountLock(userId, session.partial.requestId);
    return { temporaryPassword };
  }

  /** After the commit, best-effort: a store fault must not fail a reset that has committed. */
  private async clearAccountLock(userId: string, requestId: string | undefined): Promise<void> {
    try {
      await this.accountLock.clear(this.accountLock.keyFor('user', userId, ''));
    } catch (error) {
      this.logger.error(`[${requestId ?? 'no-request-id'}] the failed-login count for user ${userId} was not cleared`, safeTrace(error));
    }
  }

  /** Frees the seat (HANDOVER section 5.5); the row and its history stay. In the request's transaction. */
  async deactivate(id: string): Promise<UserChangeResult> {
    return (await this.apply(id, { active: false }, currentTenant().db)).result;
  }

  /** Takes a seat again, so it is refused when the project is full. In the request's transaction. */
  async reactivate(id: string): Promise<UserChangeResult> {
    return (await this.apply(id, { active: true }, currentTenant().db)).result;
  }

  /** M17 (M17-i): USER_DE_IDENTIFIED (409) when `userId` (the row's id) was de-identified. */
  private async assertNotDeIdentified(userId: string): Promise<void> {
    if (await isDeIdentified(this.prisma.db, currentTenant().companyId, userId)) {
      throw DomainException.conflict(ERROR_CODES.USER_DE_IDENTIFIED);
    }
  }

  /** Spends every unused reset link of the user (raseed_app holds UPDATE on "usedAt" only). */
  private async voidResetLinks(userId: string): Promise<void> {
    await this.prisma.db.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
  }

  private async find(id: string) {
    // RLS hides other companies' rows: a foreign id is NOT_FOUND, never FORBIDDEN.
    const user = await this.prisma.db.user.findFirst({ where: { id }, select: USER_SELECT });
    if (!user) throw DomainException.notFound('user');
    return user;
  }

  private translateUniqueViolation(error: unknown, field: 'email' | 'phone'): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return DomainException.conflict(field === 'email' ? ERROR_CODES.EMAIL_TAKEN : ERROR_CODES.PHONE_TAKEN);
    }
    return error;
  }
}
