import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { PlatformAdmin } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PlatformDirectoryService } from './platform-directory.service';
import { PlatformTokenService } from './platform-token.service';

// The signed-in platform admin. A field of its own, never `req.auth`: `req.auth` is what wakes the tenant
// transaction interceptor and RolesGuard, and a platform request has no company.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      platformAdmin?: PlatformAdmin;
    }
  }
}

/**
 * D-053: verifies a platform token (secret, audience, expiry), then the admin's `active` and
 * `sessionVersion` against platform_admins, through PlatformDirectoryService. Any failure is 401
 * UNAUTHENTICATED, the same answer whatever was wrong. Applied by `@PlatformAuth()`.
 */
@Injectable()
export class PlatformAuthGuard implements CanActivate {
  constructor(
    private readonly tokens: PlatformTokenService,
    private readonly directory: PlatformDirectoryService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const [scheme, token] = (req.header('authorization') ?? '').split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) throw DomainException.unauthenticated();

    let claims: { sub: string; sv: number };
    try {
      claims = this.tokens.verify(token);
    } catch {
      throw DomainException.unauthenticated();
    }
    const admin = await this.directory.findAdmin({ id: claims.sub });
    if (!admin || !admin.active || admin.sessionVersion !== claims.sv) throw DomainException.unauthenticated();
    req.platformAdmin = { id: admin.id, email: admin.email, name: admin.name };
    return true;
  }
}
