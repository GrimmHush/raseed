import { applyDecorators, createParamDecorator, UseGuards, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { PlatformAdmin } from '@raseed/shared';
import { Public } from '../auth/decorators/public.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { PlatformAuthGuard } from './platform-auth.guard';

/**
 * D-053: a platform-admin route. `@Public()` to the tenant JwtAuthGuard (so no tenant token is wanted, and the
 * tenant transaction interceptor opens nothing), and guarded by PlatformAuthGuard instead. Put it on the
 * CONTROLLER class, so a route added there later cannot end up public and unguarded.
 */
export const PlatformAuth = () => applyDecorators(Public(), UseGuards(PlatformAuthGuard));

/** The signed-in platform admin. Only on `@PlatformAuth()` routes; anywhere else it is a bug (401). */
export const CurrentPlatformAdmin = createParamDecorator((_: unknown, context: ExecutionContext): PlatformAdmin => {
  const admin = context.switchToHttp().getRequest<Request>().platformAdmin;
  if (!admin) throw DomainException.unauthenticated();
  return admin;
});
