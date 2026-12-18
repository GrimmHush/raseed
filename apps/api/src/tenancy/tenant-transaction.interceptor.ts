import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { firstValueFrom, from, type Observable } from 'rxjs';
import { ALLOW_WHEN_PASSWORD_CHANGE_REQUIRED_KEY } from '../auth/decorators/allow-when-password-change-required.decorator';
import { accessFor } from '../billing/subscription-access.decorators';
import { SubscriptionService } from '../billing/subscription.service';
import { ContinuedUseService } from '../legal/continued-use.service';
import { PrismaService } from '../prisma/prisma.service';
import { TenantSessionCheck } from './tenant-session-check';
import { MANUAL_TENANT_TX_KEY, RETRY_ON_DEADLOCK_KEY, TENANT_TX_TIMEOUT_KEY } from './transaction-timeout.decorator';

@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    private readonly subscriptions: SubscriptionService,
    private readonly continuedUse: ContinuedUseService,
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
    // M8 Task 9: the route mark for a user who must change a temporary password. Absent, verify refuses them.
    const options = {
      allowPasswordChangeRequired:
        this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_WHEN_PASSWORD_CHANGE_REQUIRED_KEY, targets) === true,
    };

    // A5: the route opens its own transaction (and runs the session check in it) once it has
    // done its database-free work, such as buffering and parsing an upload. A4: a write route's
    // read-only check still runs here first, in one short transaction, so a read-only company's
    // upload is refused before multer reads its body. `/sync/commands` is exempt here and refuses
    // per command instead.
    // M8 Task 9: the pre-check runs for EVERY manual route, an exempt or read one included, so a user who
    // must change a temporary password is refused before the handler parses anything (a sync push answers
    // 403 PASSWORD_CHANGE_REQUIRED, not a body error, and records nothing). The route's own check in its
    // transaction stays the second line. Costs one short transaction per manual request.
    if (this.reflector.getAllAndOverride<boolean | undefined>(MANUAL_TENANT_TX_KEY, targets)) {
      return from(
        (async () => {
          const refusal = await this.prisma.runInTenant(partial, (db) =>
            TenantSessionCheck.verifyCommitting(db, auth, gate, options),
          );
          // M17c (T6): the session check passed (a read-only refusal is still a valid session).
          await this.continuedUse.record(partial);
          if (refusal) throw refusal;
          return firstValueFrom(next.handle(), { defaultValue: undefined });
        })(),
      );
    }
    const timeoutMs = this.reflector.getAllAndOverride<number | undefined>(TENANT_TX_TIMEOUT_KEY, targets);
    // M18 (M18-d, D-171): a deadlocked attempt is rolled back and run again once, the session check and the handler
    // included, in a new transaction. Only the attempt that commits returns, so AfterCommitInterceptor (outer) sees one
    // value and runs its effect once. Opt-in per route, after its handler was checked for outside effects.
    const retryOnDeadlock = this.reflector.getAllAndOverride<boolean | undefined>(RETRY_ON_DEADLOCK_KEY, targets) === true;
    const txOptions = {
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(retryOnDeadlock ? { retryOnDeadlock: 1 } : {}),
    };

    return from(
      (async () => {
        // M17c (T6, C5): set once the session check passed, so continued use is recorded for this request whatever
        // the handler then does, after the request's transaction settled (ContinuedUseService explains why).
        // M18 (D-171): a deadlock retry runs the check again; this stays set and the record still runs once.
        let sessionValid = false;
        try {
          const outcome = await this.prisma.runInTenant(
            partial,
            async (db) => {
              // A refusal is returned, not thrown, so the transaction commits the subscription's
              // write-through (an expired trial's first request records READ_ONLY), then refuses.
              const refusal = await TenantSessionCheck.verifyCommitting(db, auth, gate, options);
              sessionValid = true;
              if (refusal) return { refusal };
              // Held open across the handler; responses are buffered, not streamed.
              // defaultValue: a 204 handler emits a value, but be safe on empty streams.
              return { value: await firstValueFrom(next.handle(), { defaultValue: undefined }) };
            },
            Object.keys(txOptions).length === 0 ? undefined : txOptions,
          );
          if ('refusal' in outcome) throw outcome.refusal;
          return outcome.value;
        } finally {
          if (sessionValid) await this.continuedUse.record(partial);
        }
      })(),
    );
  }
}
