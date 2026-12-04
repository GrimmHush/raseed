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
 * A5: the global interceptor opens NO transaction for this route. JWT auth and the @Roles guards
 * still run (guards precede interceptors), and the token's shape is still checked. The handler must
 * open its own with `prisma.runInTenant(TenantSessionCheck.contextFor(req, auth), fn)` and call
 * `TenantSessionCheck.verify(db, auth, gate)` first inside `fn`; until then it must not touch the
 * database. For an upload, whose body must stream and be parsed without holding a connection.
 * D-049 (A4): for a `write` or `export` route the interceptor still runs the read-only check first,
 * in its own short transaction, so a read-only company is refused before the body is read.
 */
export const ManualTenantTransaction = () => SetMetadata(MANUAL_TENANT_TX_KEY, true);
