import type { Request } from 'express';
import { ERROR_CODES } from '@raseed/shared';
import type { AccessPayload } from '../auth/token.service';
import { DomainException } from '../common/errors/domain.exception';
import type { TenantContext } from './tenant-context';
import type { TenantDb } from './tenant.extension';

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
   * sessionVersion, activeDeviceId, role and homeProjectId. Must run before the handler's work.
   */
  async verify(db: TenantDb, auth: AccessPayload): Promise<void> {
    const user = await db.user.findUnique({
      where: { id: auth.sub },
      select: { sessionVersion: true, active: true, activeDeviceId: true, role: true, homeProjectId: true },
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
  },
};
