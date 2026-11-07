import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { DomainException } from '../../common/errors/domain.exception';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { TokenService, type AccessPayload } from '../token.service';

// Same style as request-id.middleware.ts: augment the global Express namespace.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AccessPayload;
    }
  }
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const header = req.header('authorization') ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw DomainException.unauthenticated();
    }

    try {
      // Signature and expiry only. sessionVersion, active and the device
      // binding are checked in TenantTransactionInterceptor, where a scoped
      // query is available.
      req.auth = this.tokens.verifyAccess(token);
    } catch {
      throw DomainException.unauthenticated();
    }
    return true;
  }
}
