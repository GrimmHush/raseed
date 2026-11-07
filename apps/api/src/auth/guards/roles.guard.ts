import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { RoleValue } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import { ROLES_KEY } from '../decorators/roles.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowed = this.reflector.getAllAndOverride<RoleValue[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowed || allowed.length === 0) return true;

    const role = context.switchToHttp().getRequest<Request>().auth?.role;
    if (!role) throw DomainException.unauthenticated();
    if (!allowed.includes(role)) throw DomainException.forbidden({ required: allowed });
    return true;
  }
}
