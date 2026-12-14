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

/** A @ManualTenantTransaction route's session: the service opens the transaction itself. */
export interface ResetPasswordSession {
  partial: Omit<TenantContext, 'db'>;
  auth: AccessPayload;
  gate: SubscriptionGate;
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
  ) {}

  private readonly logger = new Logger(UsersService.name);

  /**
   * `seats` is for `projectId` when given, else the caller's own home project, else null.
   * It feeds the "2 of 3 used" counter (section 8.13) only; it takes no lock and decides nothing.
   */
  async list(projectId?: string) {
    const where = projectId ? { homeProjectId: projectId } : {};
    const orderBy = { createdAt: 'asc' as const };
    const users =
      currentTenant().role === Role.MANAGEMENT
        ? (await this.prisma.db.user.findMany({ where, select: LAST_SIGN_IN_SELECT, orderBy })).map(({ mfaEnabled, ...user }) => ({
            ...user,
            mfaEnrolled: mfaEnabled,
          }))
        : await this.prisma.db.user.findMany({ where, select: USER_SELECT, orderBy });
    const seatProject = projectId ?? currentTenant().homeProjectId;
    return { users, seats: seatProject ? await this.entitlements.seatUsage(seatProject) : null };
  }

  /** Returns the temporary password once. It is never stored in clear, logged or audited. */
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
          ...(input.locale ? { locale: input.locale } : {}),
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

    // The audit row carries what was granted, never the password or the hash.
    await this.audit.record({
      action: 'USER_CREATED',
      entity: 'User',
      entityId: user.id,
      after: { name: user.name, role: user.role, homeProjectId: user.homeProjectId },
    });
    return { user, temporaryPassword };
  }

  /**
   * `reauthRequired` is true when the role or home project changed: the interceptor
   * revalidates both claims against the row on every request, so the user's next call is
   * UNAUTHENTICATED until they refresh (which re-reads the row) or log in again.
   */
  async update(id: string, input: UpdateUserInput) {
    // Lock first, read after: every decision below (is the user active, which project, how
    // full) comes from rows read while the company lock is held.
    await this.entitlements.lockCompany();
    const actorId = requireUserId();
    const before = await this.find(id);

    const role = input.role ?? (before.role as RoleValue);
    const homeProjectId = input.homeProjectId ?? before.homeProjectId;
    const active = input.active ?? before.active;
    const roleChanged = role !== before.role;
    const homeChanged = homeProjectId !== before.homeProjectId;

    // Locking yourself out of the only account that can undo it is not a change to offer.
    // Compared on the ROW id, never the path param: z.string().uuid() accepts any case and Postgres matches
    // uuids case-insensitively, so a re-cased own id would otherwise slip past (Task 9 review, r1).
    if (before.id === actorId && (roleChanged || !active)) {
      throw DomainException.forbidden({ reason: 'SELF_CHANGE' });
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

    if (Object.keys(data).length === 0) return { user: before, reauthRequired: false };

    const user = await this.prisma.db.user.update({ where: { id: before.id }, data, select: USER_SELECT });
    // Final review I1: deactivating kills any outstanding reset link, so a reactivation within its 30
    // minutes does not bring it back. After the user row update, the lock order forgot and reset use.
    if (activeChanged && !active) await this.voidResetLinks(before.id);
    if (Object.keys(now).length > 0) {
      await this.audit.record({
        action: 'USER_UPDATED',
        entity: 'User',
        entityId: before.id,
        before: was as Prisma.InputJsonObject,
        after: now as Prisma.InputJsonObject,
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
    return { user, reauthRequired: roleChanged || homeChanged };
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

  /** Frees the seat (HANDOVER section 5.5); the row and its history stay. */
  deactivate(id: string) {
    return this.update(id, { active: false });
  }

  /** Takes a seat again, so it is refused when the project is full. */
  reactivate(id: string) {
    return this.update(id, { active: true });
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
