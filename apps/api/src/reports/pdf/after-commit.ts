import { Injectable, StreamableFile, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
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

/** Registered before TenantTransactionInterceptor, so it is the outer one and sees the committed result. */
@Injectable()
export class AfterCommitInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      mergeMap((value) => {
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
}
