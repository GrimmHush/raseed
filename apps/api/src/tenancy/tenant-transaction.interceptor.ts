import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { firstValueFrom, from, type Observable } from 'rxjs';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.auth;
    // Public routes have no payload; they run with no tenant context and so
    // cannot touch a tenant model (the extension throws if they try).
    if (!auth) return next.handle();

    // Shape check: a validly signed token with a malformed cid would otherwise
    // reach Postgres as a uuid cast error and surface as a 500, not a 401.
    // The same applies to sub, which keys the session lookup below.
    if (
      typeof auth.cid !== 'string' ||
      !UUID_SHAPE.test(auth.cid) ||
      typeof auth.sub !== 'string' ||
      !UUID_SHAPE.test(auth.sub)
    ) {
      throw DomainException.unauthenticated();
    }

    return from(
      this.prisma.runInTenant(
        {
          companyId: auth.cid,
          userId: auth.sub,
          role: auth.role,
          homeProjectId: auth.hpid,
          deviceId: auth.did,
          requestId: req.requestId,
          ip: req.ip,
        },
        async (db) => {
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

          // Held open across the handler; responses are buffered, not streamed.
          // defaultValue: a 204 handler emits a value, but be safe on empty streams.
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

          return firstValueFrom(next.handle(), { defaultValue: undefined });
        },
      ),
    );
  }
}
