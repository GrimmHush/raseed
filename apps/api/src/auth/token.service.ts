import { Injectable, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { RoleValue } from '@raseed/shared';
import { getEnv, type Env } from '../config/env';

/**
 * M14 (Ruling M14-d, D-108): every tenant access and refresh token is signed with this issuer and audience.
 * A token meant for something else (the platform console, a later tenant MFA challenge with its own audience)
 * must never pass as an access token, whatever secret it was signed with.
 */
export const TOKEN_ISSUER = 'raseed-api';
export const TOKEN_AUDIENCE = 'raseed';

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

/** The registered claims the service adds; they are checked on verify and are not part of the session. */
interface SignedClaims {
  typ?: unknown;
  iss?: unknown;
  aud?: unknown;
}

@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    // Optional so Nest does not try to resolve the Env type as a provider.
    @Optional() private readonly env: Env = getEnv(),
  ) {}

  signAccess(payload: AccessPayload): string {
    return this.jwt.sign(
      { ...payload, typ: 'access' },
      {
        secret: this.env.JWT_ACCESS_SECRET,
        expiresIn: this.env.JWT_ACCESS_TTL,
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE,
      },
    );
  }

  signRefresh(payload: Omit<RefreshPayload, 'typ'>): string {
    return this.jwt.sign({ ...payload, typ: 'refresh' } satisfies RefreshPayload, {
      secret: this.env.JWT_REFRESH_SECRET,
      expiresIn: this.env.JWT_REFRESH_TTL,
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });
  }

  /**
   * Strict from the first M14 release (Ruling M14-d): an access token lives 15 minutes, so one issued before it
   * (no iss, aud or typ) costs its holder at most one refresh. The positive checks below, not only the library's
   * `audience` option, are what Task 7 relies on: the library accepts an audience ARRAY that merely contains
   * 'raseed', and checks no `typ` at all.
   */
  verifyAccess(token: string): AccessPayload {
    const payload = this.jwt.verify<AccessPayload & SignedClaims>(token, {
      secret: this.env.JWT_ACCESS_SECRET,
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });
    if (payload.typ !== 'access') throw new Error('jwt typ invalid: not an access token');
    if (payload.aud !== TOKEN_AUDIENCE) throw new Error('jwt audience invalid: not exactly raseed');
    return payload;
  }

  verifyRefresh(token: string): RefreshPayload {
    const payload = this.jwt.verify<RefreshPayload & SignedClaims>(token, {
      secret: this.env.JWT_REFRESH_SECRET,
      algorithms: ['HS256'],
    });
    if (payload.typ !== 'refresh') throw new Error('not a refresh token');
    // TODO(2027-01-13, D-108): make refresh tokens strict on iss/aud -- verify with `issuer` and `audience` as
    // verifyAccess does, and drop this claim-less branch. Until then a refresh cookie issued before M14 (30-day
    // JWT_REFRESH_TTL, no iss or aud) still refreshes, so the release signs nobody out. A token that carries
    // either claim is new and must carry both, exactly.
    const claimLess = payload.iss === undefined && payload.aud === undefined;
    if (!claimLess) {
      if (payload.iss !== TOKEN_ISSUER) throw new Error('jwt issuer invalid');
      if (payload.aud !== TOKEN_AUDIENCE) throw new Error('jwt audience invalid');
    }
    return payload;
  }
}
