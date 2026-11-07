import { Injectable, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { RoleValue } from '@raseed/shared';
import { getEnv, type Env } from '../config/env';

export interface AccessPayload {
  /** User id. */
  sub: string;
  /** Company id -- opens the tenant context without a DB round trip. */
  cid: string;
  role: RoleValue;
  /** Home project id, null for company-wide roles (Q1). */
  hpid: string | null;
  /** sessionVersion at issue time (HANDOVER section 5). */
  sv: number;
  /** Device id this session is bound to. */
  did: string;
}

export interface RefreshPayload {
  sub: string;
  /**
   * Company id. Lets refresh open an ordinary tenant context instead of
   * reaching for the cross-tenant client: the cookie is signed, so this value
   * is as trustworthy as the one in an access token.
   */
  cid: string;
  sv: number;
  did: string;
  typ: 'refresh';
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    // Optional so Nest does not try to resolve the Env type as a provider.
    @Optional() private readonly env: Env = getEnv(),
  ) {}

  signAccess(payload: AccessPayload): string {
    return this.jwt.sign(payload, {
      secret: this.env.JWT_ACCESS_SECRET,
      expiresIn: this.env.JWT_ACCESS_TTL,
    });
  }

  signRefresh(payload: Omit<RefreshPayload, 'typ'>): string {
    return this.jwt.sign(
      { ...payload, typ: 'refresh' } satisfies RefreshPayload,
      { secret: this.env.JWT_REFRESH_SECRET, expiresIn: this.env.JWT_REFRESH_TTL },
    );
  }

  verifyAccess(token: string): AccessPayload {
    const payload = this.jwt.verify<AccessPayload & { typ?: string }>(token, {
      secret: this.env.JWT_ACCESS_SECRET,
      algorithms: ['HS256'],
    });
    // Separate secrets already prevent cross-use; this is belt and braces and
    // documents the intent for whoever reads it next.
    if (payload.typ === 'refresh') throw new Error('refresh token presented as access token');
    return payload;
  }

  verifyRefresh(token: string): RefreshPayload {
    const payload = this.jwt.verify<RefreshPayload>(token, {
      secret: this.env.JWT_REFRESH_SECRET,
      algorithms: ['HS256'],
    });
    if (payload.typ !== 'refresh') throw new Error('not a refresh token');
    return payload;
  }
}
