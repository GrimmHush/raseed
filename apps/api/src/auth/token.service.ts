import { Injectable, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { MFA_TOKEN_TTL_SECONDS, type RoleValue } from '@raseed/shared';
import { getEnv, type Env } from '../config/env';

/**
 * M14 (Ruling M14-d, D-108): every tenant access and refresh token is signed with this issuer and audience.
 * A token meant for something else (the platform console, a later tenant MFA challenge with its own audience)
 * must never pass as an access token, whatever secret it was signed with.
 */
export const TOKEN_ISSUER = 'raseed-api';
export const TOKEN_AUDIENCE = 'raseed';

/**
 * M14 (O1, D-110): the tenant two-step sign-in challenge's audience. Signed with JWT_ACCESS_SECRET like an access
 * token, so it is the audience and `typ: 'mfa'` that keep it from passing as one (verifyAccess checks both
 * positively), and verifyMfa refuses an access token the same way.
 */
export const MFA_TOKEN_AUDIENCE = 'raseed-tenant-mfa';

/**
 * The password step's challenge (D-110): who, which company, the `sessionVersion` the password step saw, and the
 * device that asked. The verify step binds exactly this device, and finishes only if `sessionVersion` is still
 * `sv` (a compare-and-set), so a challenge signs in at most once.
 */
export interface MfaChallengePayload {
  sub: string;
  cid: string;
  sv: number;
  did: string;
}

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

  /** D-110: the five-minute challenge the password step hands an enrolled user. */
  signMfa(payload: MfaChallengePayload): string {
    return this.jwt.sign(
      { sub: payload.sub, cid: payload.cid, sv: payload.sv, did: payload.did, typ: 'mfa' },
      {
        secret: this.env.JWT_ACCESS_SECRET,
        expiresIn: MFA_TOKEN_TTL_SECONDS,
        issuer: TOKEN_ISSUER,
        audience: MFA_TOKEN_AUDIENCE,
      },
    );
  }

  /**
   * Throws on a bad signature, expiry, another issuer or audience (an access token included), another `typ`, or
   * claims of the wrong type. The caller still checks `cid` and `sub` are uuids before opening a tenant context.
   */
  verifyMfa(token: string): MfaChallengePayload {
    const claims = this.jwt.verify<Record<string, unknown>>(token, {
      secret: this.env.JWT_ACCESS_SECRET,
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: MFA_TOKEN_AUDIENCE,
    });
    if (claims.typ !== 'mfa') throw new Error('jwt typ invalid: not an MFA challenge');
    if (claims.aud !== MFA_TOKEN_AUDIENCE) throw new Error('jwt audience invalid: not exactly the MFA audience');
    const { sub, cid, sv, did } = claims;
    if (typeof sub !== 'string' || typeof cid !== 'string' || typeof sv !== 'number' || typeof did !== 'string') {
      throw new Error('malformed MFA challenge');
    }
    return { sub, cid, sv, did };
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
