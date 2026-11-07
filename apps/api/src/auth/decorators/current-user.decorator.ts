import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { currentTenant, type TenantContext } from '../../tenancy/tenant-context';

/**
 * Reads from the tenant context, not from the request object, so a handler can
 * never see a user the interceptor has not already validated this request.
 */
export const CurrentUser = createParamDecorator(
  (field: keyof TenantContext | undefined, _ctx: ExecutionContext) => {
    const tenant = currentTenant();
    return field ? tenant[field] : tenant;
  },
);
