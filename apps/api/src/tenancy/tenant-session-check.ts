import { HttpStatus } from '@nestjs/common';
import type { Request } from 'express';
import { ERROR_CODES, subscriptionWritable, type SubscriptionStatusValue } from '@raseed/shared';
import type { AccessPayload } from '../auth/token.service';
import type { SubscriptionAccess } from '../billing/subscription-access.decorators';
import { DomainException } from '../common/errors/domain.exception';
import type { TenantContext } from './tenant-context';
import type { TenantDb } from './tenant.extension';

/** What `verify` needs to resolve the subscription: `SubscriptionService`, in the caller's transaction. */
export interface SubscriptionReader {
  current(): Promise<{ status: SubscriptionStatusValue } | null>;
}

/** D-049: the route's access class and the resolver. Omitted, `verify` checks the session only. */
export interface SubscriptionGate {
  access: SubscriptionAccess;
  subscriptions: SubscriptionReader;
}

/**
 * M8 Task 9: what the route allows beyond the defaults. Omitted, the strictest rules apply: a user with
 * `mustChangePassword` is refused. Only the interceptor passes `allowPasswordChangeRequired`, read from the
 * route's `@AllowWhenPasswordChangeRequired()`; the manual-transaction services never do.
 */
export interface SessionCheckOptions {
  allowPasswordChangeRequired?: boolean;
}

/** True for the refusal `verify` throws when a read-only company calls a write or export route. */
export function isReadOnlyRefusal(error: unknown): error is DomainException {
  return error instanceof DomainException && error.code === ERROR_CODES.SUBSCRIPTION_READ_ONLY;
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The per-request session rules, shared by TenantTransactionInterceptor and the routes that open
 * their own transaction (@ManualTenantTransaction, A5), so neither path can drift from the other.
 */
export const TenantSessionCheck = {
  /**
   * Shape check, then the tenant context the token describes. A validly signed token with a
   * malformed cid would otherwise reach Postgres as a uuid cast error and surface as a 500, not a
   * 401. The same applies to sub, which keys the session lookup in `verify`.
   */
  contextFor(req: Request, auth: AccessPayload): Omit<TenantContext, 'db'> {
    if (
      typeof auth.cid !== 'string' ||
      !UUID_SHAPE.test(auth.cid) ||
      typeof auth.sub !== 'string' ||
      !UUID_SHAPE.test(auth.sub)
    ) {
      throw DomainException.unauthenticated();
    }
    return {
      companyId: auth.cid,
      userId: auth.sub,
      role: auth.role,
      homeProjectId: auth.hpid,
      deviceId: auth.did,
      requestId: req.requestId,
      ip: req.ip,
    };
  },

  /**
   * The token's claims against the user row, inside the request's transaction: active,
   * sessionVersion, activeDeviceId, role and homeProjectId, then mustChangePassword (M8 Task 9) and the
   * subscription. Must run before the handler's work.
   */
  async verify(db: TenantDb, auth: AccessPayload, gate?: SubscriptionGate, options: SessionCheckOptions = {}): Promise<void> {
    const user = await db.user.findUnique({
      where: { id: auth.sub },
      select: {
        sessionVersion: true,
        active: true,
        activeDeviceId: true,
        role: true,
        homeProjectId: true,
        mustChangePassword: true,
      },
    });

    // Null means the token's company does not match the user's row, so
    // RLS filtered it out -- a forged cid. Same response as a bad token.
    if (!user) throw DomainException.unauthenticated();
    if (!user.active) throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);
    if (user.sessionVersion !== auth.sv || user.activeDeviceId !== auth.did) {
      // HANDOVER section 5: the account was opened on another device.
      throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
    }

    // The token's role and home project are claims, not facts: RolesGuard
    // has already trusted them, so confirm them against the row we just
    // read. A demotion or reassignment must not wait out the token TTL.
    // UNAUTHENTICATED rather than SESSION_REPLACED (wrong meaning: nobody
    // logged in elsewhere) and rather than a new code (the client's
    // reaction is the same: refresh, which re-reads role from the row,
    // or log in again).
    if (user.role !== auth.role || user.homeProjectId !== auth.hpid) {
      throw DomainException.unauthenticated();
    }

    // M8 Task 9: a temporary password must be changed before anything else. Fails closed: refused unless
    // the caller says the route is one of the four allowed. After the session checks (a stale token is
    // still 401 first) and before the subscription, so a flagged user is told the one thing they can fix.
    // Thrown, never returned by verifyCommitting: a sync push is refused whole, with nothing recorded.
    if (user.mustChangePassword && options.allowPasswordChangeRequired !== true) {
      throw new DomainException(ERROR_CODES.PASSWORD_CHANGE_REQUIRED, HttpStatus.FORBIDDEN);
    }

    // D-049. After the session (a stale token is 401 first), resolve the subscription at the clock's
    // now. `current()` writes an expired trial or lapsed period through to the row before the verdict.
    // Reads and exempt routes are never refused, so they skip the lookup. A company with no row
    // fails closed, as the state machine does for a row missing its dates.
    if (gate && (gate.access === 'write' || gate.access === 'export')) {
      const status = (await gate.subscriptions.current())?.status ?? 'READ_ONLY';
      if (!subscriptionWritable(status)) {
        throw new DomainException(ERROR_CODES.SUBSCRIPTION_READ_ONLY, HttpStatus.FORBIDDEN, { status });
      }
    }
  },

  /**
   * `verify`, with its read-only refusal returned instead of thrown. A throw inside `runInTenant` rolls the
   * transaction back, which would undo `current()`'s write-through and audit; returned, the caller lets the
   * transaction commit and throws (or rejects the command) after it. Session failures still throw.
   */
  async verifyCommitting(
    db: TenantDb,
    auth: AccessPayload,
    gate: SubscriptionGate,
    options: SessionCheckOptions = {},
  ): Promise<DomainException | null> {
    try {
      await TenantSessionCheck.verify(db, auth, gate, options);
      return null;
    } catch (error) {
      if (isReadOnlyRefusal(error)) return error;
      throw error;
    }
  },
};
