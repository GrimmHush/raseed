import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { RoleValue } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';

/**
 * Deny by default (M14-h). A `@Public` route has no tenant role to check (sign-in, health, webhooks, and
 * the platform realm, which `@PlatformAuth()` makes public to the tenant guards and guards itself).
 * Every other route must declare its roles, `@Roles(...)` or `@AnyTenantRole()`; one with none, or an
 * empty `@Roles()`, is refused 403 FORBIDDEN `{ reason: 'NO_ROLE_DECLARED' }`, so a forgotten
 * decorator fails closed. The role matrix e2e holds every route to its declared roles.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowed = this.reflector.getAllAndOverride<RoleValue[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowed || allowed.length === 0) {
      const targets = [context.getHandler(), context.getClass()];
      if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets)) return true;
      throw DomainException.forbidden({ reason: 'NO_ROLE_DECLARED' });
    }

    const role = context.switchToHttp().getRequest<Request>().auth?.role;
    if (!role) throw DomainException.unauthenticated();
    if (!allowed.includes(role)) throw DomainException.forbidden({ required: allowed });
    return true;
  }
}
