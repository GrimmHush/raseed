import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { currentTenant, type TenantContext } from '../../tenancy/tenant-context';

/** The tenant context minus `db`, the live transaction client, which must never reach a handler's return value. */
export type CurrentUserContext = Omit<TenantContext, 'db'>;

/**
 * Reads from the tenant context, not from the request object, so a handler can
 * never see a user the interceptor has not already validated this request.
 *
 * With no field it returns the context WITHOUT `db`: a handler that returned the
 * whole object would try to serialise a Prisma transaction client. `db` is not
 * selectable here either; handlers reach it through PrismaService.db.
 */
export const CurrentUser = createParamDecorator(
  (field: keyof CurrentUserContext | undefined, _ctx: ExecutionContext): unknown => {
    const { db: _db, ...tenant } = currentTenant();
    return field ? tenant[field] : tenant;
  },
);
