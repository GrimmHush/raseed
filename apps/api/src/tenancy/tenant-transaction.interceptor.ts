import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { firstValueFrom, from, type Observable } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { TenantSessionCheck } from './tenant-session-check';
import { MANUAL_TENANT_TX_KEY, TENANT_TX_TIMEOUT_KEY } from './transaction-timeout.decorator';

@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.auth;
    // Public routes have no payload; they run with no tenant context and so
    // cannot touch a tenant model (the extension throws if they try).
    if (!auth) return next.handle();

    // Checked for every authenticated route, a manual one included.
    const partial = TenantSessionCheck.contextFor(req, auth);

    const targets = [context.getHandler(), context.getClass()];
    // A5: the route opens its own transaction (and runs the session check in it) once it has
    // done its database-free work, such as buffering and parsing an upload.
    if (this.reflector.getAllAndOverride<boolean | undefined>(MANUAL_TENANT_TX_KEY, targets)) return next.handle();
    const timeoutMs = this.reflector.getAllAndOverride<number | undefined>(TENANT_TX_TIMEOUT_KEY, targets);

    return from(
      this.prisma.runInTenant(
        partial,
        async (db) => {
          await TenantSessionCheck.verify(db, auth);
          // Held open across the handler; responses are buffered, not streamed.
          // defaultValue: a 204 handler emits a value, but be safe on empty streams.
          return firstValueFrom(next.handle(), { defaultValue: undefined });
        },
        timeoutMs === undefined ? undefined : { timeoutMs },
      ),
    );
  }
}
