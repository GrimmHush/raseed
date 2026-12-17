import { Injectable, Logger, StreamableFile, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import type { Response } from 'express';
import { from, mergeMap, of, type Observable } from 'rxjs';

/**
 * A file a handler has prepared but not yet produced. The handler reads everything it needs inside the
 * request's tenant transaction and returns this; `AfterCommitInterceptor`, which wraps the
 * transaction interceptor, calls `produce` only after that transaction has committed. So a PDF render
 * (up to 20 seconds, D-033) never holds a pooled connection or runs into the transaction's timeout
 * (`PrismaService.runInTenant`: "Long report and PDF endpoints must not run inside this
 * interceptor-held transaction").
 *
 * `produce` must not touch the database: it runs with no transaction.
 */
export class DeferredFile {
  constructor(
    readonly produce: () => Promise<Buffer>,
    /** Set only once the file exists, so a failure is answered as JSON, not labelled a PDF. */
    readonly headers: Record<string, string>,
  ) {}
}

/**
 * M18 (ruling M18-g, D-168): an answer with something to do once the request's transaction has committed, such as an
 * email. The handler reads everything the effect needs inside the transaction and returns this; `AfterCommitInterceptor`
 * runs `effect` once, after the commit, then answers `value`. Only the committed attempt's value reaches the
 * interceptor, so a transaction run again after a deadlock (T6) still runs the effect once, and a rolled-back one never.
 *
 * `effect` must not touch the database (it runs with no transaction), and should handle its own failures; one that still
 * throws or rejects is logged by its error class only (a message may quote an address, M16-i) and `value` is answered:
 * the change has committed. The response waits for it.
 */
export class AfterCommitEffect<T> {
  constructor(
    readonly value: T,
    readonly effect: () => Promise<void> | void,
  ) {}
}

/** Registered before TenantTransactionInterceptor, so it is the outer one and sees the committed result. */
@Injectable()
export class AfterCommitInterceptor implements NestInterceptor {
  private readonly logger = new Logger('AfterCommit');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      mergeMap((value) => {
        if (value instanceof AfterCommitEffect) return from(this.runEffect(context, value));
        if (!(value instanceof DeferredFile)) return of(value);
        return from(
          value.produce().then((file) => {
            context.switchToHttp().getResponse<Response>().set(value.headers);
            return new StreamableFile(file);
          }),
        );
      }),
    );
  }

  private async runEffect(context: ExecutionContext, answer: AfterCommitEffect<unknown>): Promise<unknown> {
    try {
      await answer.effect();
    } catch (error) {
      const req = context.switchToHttp().getRequest<{ requestId?: string }>();
      this.logger.error(`[${req.requestId ?? 'no-request-id'}] an after-commit effect failed`, error instanceof Error ? error.name : 'error');
    }
    return answer.value;
  }
}
