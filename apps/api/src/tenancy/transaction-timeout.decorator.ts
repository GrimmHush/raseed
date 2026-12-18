import { SetMetadata } from '@nestjs/common';

export const TENANT_TX_TIMEOUT_KEY = 'tenantTransactionTimeoutMs';
export const MANUAL_TENANT_TX_KEY = 'manualTenantTransaction';

/**
 * D-039: the request transaction's timeout for this route, in place of runInTenant's 15 s default.
 * Read by TenantTransactionInterceptor. For the few routes that legitimately work long inside one
 * transaction (an import commit); each such route holds a pooled connection for that long.
 */
export const TenantTransactionTimeout = (ms: number) => SetMetadata(TENANT_TX_TIMEOUT_KEY, ms);

/**
 * A5: the global interceptor holds NO transaction across this route's handler. JWT auth and the @Roles guards
 * still run (guards precede interceptors), and the token's shape is still checked. The handler must
 * open its own with `prisma.runInTenant(TenantSessionCheck.contextFor(req, auth), fn)` and call
 * `TenantSessionCheck.verify(db, auth, gate)` first inside `fn`; until then it must not touch the
 * database. For an upload, whose body must stream and be parsed without holding a connection.
 * D-049 (A4): for a `write` or `export` route the interceptor still runs the read-only check first,
 * in its own short transaction, so a read-only company is refused before the body is read.
 * M8 Task 9: that short pre-check now runs for every manual route (the subscription part only for `write`
 * and `export`), so a user who must change a temporary password is refused before the handler parses its
 * body. The handler's own `verify` stays the second line; it passes no options, so it refuses them too.
 */
export const ManualTenantTransaction = () => SetMetadata(MANUAL_TENANT_TX_KEY, true);

export const RETRY_ON_DEADLOCK_KEY = 'retryOnDeadlock';

/**
 * M18 (ruling M18-d, D-171): the request transaction is run again, once, when it dies of a deadlock (40P01 / P2034).
 * TenantTransactionInterceptor passes `{ retryOnDeadlock: 1 }` to `PrismaService.runInTenant`, so the retried attempt is a
 * fresh transaction that runs the session check and the WHOLE handler (its pipes included) again; only the committed
 * attempt's value reaches AfterCommitInterceptor, so an `AfterCommitEffect` or a `DeferredFile` still runs once.
 *
 * Opt-in, per route, and only after the handler was read in full: it may have NO effect outside its transaction before it
 * returns (no email, no provider or other HTTP call, no write on another connection, no process state a second run would
 * double). Anything to do after the commit goes through `AfterCommitEffect`. Every route carrying it is listed in
 * `RETRY_REVIEWED` (`test/deadlock-retry.e2e-spec.ts`), whose meta-test fails on an unlisted one. Meaningless on a
 * `@ManualTenantTransaction()` route, whose service opens its own transactions (and passes the option itself).
 */
export const RetryOnDeadlock = () => SetMetadata(RETRY_ON_DEADLOCK_KEY, true);
