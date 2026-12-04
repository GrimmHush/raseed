import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { firstValueFrom, from, type Observable } from 'rxjs';
import { accessFor } from '../billing/subscription-access.decorators';
import { SubscriptionService } from '../billing/subscription.service';
import { PrismaService } from '../prisma/prisma.service';
import { TenantSessionCheck } from './tenant-session-check';
import { MANUAL_TENANT_TX_KEY, TENANT_TX_TIMEOUT_KEY } from './transaction-timeout.decorator';

@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    private readonly subscriptions: SubscriptionService,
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
    // D-049: refused in READ_ONLY and CANCELLED when `write` or `export`.
    const gate = { access: accessFor(this.reflector, context), subscriptions: this.subscriptions };

    // A5: the route opens its own transaction (and runs the session check in it) once it has
    // done its database-free work, such as buffering and parsing an upload. A4: a write route's
    // read-only check still runs here first, in one short transaction, so a read-only company's
    // upload is refused before multer reads its body. `/sync/commands` is exempt here and refuses
    // per command instead.
    if (this.reflector.getAllAndOverride<boolean | undefined>(MANUAL_TENANT_TX_KEY, targets)) {
      if (gate.access !== 'write' && gate.access !== 'export') return next.handle();
      return from(
        (async () => {
          const refusal = await this.prisma.runInTenant(partial, (db) => TenantSessionCheck.verifyCommitting(db, auth, gate));
          if (refusal) throw refusal;
          return firstValueFrom(next.handle(), { defaultValue: undefined });
        })(),
      );
    }
    const timeoutMs = this.reflector.getAllAndOverride<number | undefined>(TENANT_TX_TIMEOUT_KEY, targets);

    return from(
      (async () => {
        const outcome = await this.prisma.runInTenant(
          partial,
          async (db) => {
            // A refusal is returned, not thrown, so the transaction commits the subscription's
            // write-through (an expired trial's first request records READ_ONLY), then refuses.
            const refusal = await TenantSessionCheck.verifyCommitting(db, auth, gate);
            if (refusal) return { refusal };
            // Held open across the handler; responses are buffered, not streamed.
            // defaultValue: a 204 handler emits a value, but be safe on empty streams.
            return { value: await firstValueFrom(next.handle(), { defaultValue: undefined }) };
          },
          timeoutMs === undefined ? undefined : { timeoutMs },
        );
        if ('refusal' in outcome) throw outcome.refusal;
        return outcome.value;
      })(),
    );
  }
}
