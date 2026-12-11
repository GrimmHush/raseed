import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PLATFORM_MFA_TOKEN_TTL_SECONDS, PLATFORM_TOKEN_TTL_SECONDS } from '@raseed/shared';
import { getEnv } from '../config/env';

/** The audience every platform token carries; a token without it is not a platform token (D-053). */
export const PLATFORM_AUDIENCE = 'raseed-platform';

/**
 * The two-step sign-in token's audience (M10 gap 7). Another audience than PLATFORM_AUDIENCE, so neither token
 * passes for the other although both are signed with PLATFORM_JWT_SECRET.
 */
export const PLATFORM_MFA_AUDIENCE = 'raseed-platform-mfa';

/** Which second step an MFA token opens: verifying a code, or enrolling a first authenticator. */
export type PlatformMfaStage = 'verify' | 'enroll';

export interface PlatformMfaPayload {
  sub: string;
  /** sessionVersion at issue: an enrolment, a CLI reset or a deactivation since then kills the token. */
  sv: number;
  stage: PlatformMfaStage;
}

export interface PlatformAccessPayload {
  /** platform_admins.id. */
  sub: string;
  /** sessionVersion at issue time: raising it (or deactivating the admin) revokes every token. */
  sv: number;
}

/**
 * D-053: the platform realm's access tokens. Signed with PLATFORM_JWT_SECRET (never a tenant secret; env.ts
 * refuses a shared one), `aud: 'raseed-platform'`, one hour, HS256. There is no refresh token: sign in again.
 * The tenant `TokenService.verifyAccess` uses another secret, so a platform token on a tenant route is 401, and
 * this service requires the audience and the platform secret, so a tenant token here is 401 too.
 */
@Injectable()
export class PlatformTokenService {
  constructor(private readonly jwt: JwtService) {}

  sign(payload: PlatformAccessPayload): string {
    return this.jwt.sign(
      { sub: payload.sub, sv: payload.sv },
      { secret: getEnv().PLATFORM_JWT_SECRET, audience: PLATFORM_AUDIENCE, expiresIn: PLATFORM_TOKEN_TTL_SECONDS, algorithm: 'HS256' },
    );
  }

  /** Throws on a bad signature, a wrong or missing audience, expiry, or a malformed payload. */
  verify(token: string): PlatformAccessPayload {
    const claims = this.jwt.verify<Record<string, unknown>>(token, {
      secret: getEnv().PLATFORM_JWT_SECRET,
      audience: PLATFORM_AUDIENCE,
      algorithms: ['HS256'],
    });
    if (typeof claims.sub !== 'string' || typeof claims.sv !== 'number') throw new Error('malformed platform token');
    return { sub: claims.sub, sv: claims.sv };
  }

  /** The password step's token (M10 gap 7): five minutes, the MFA audience, the stage it opens. */
  signMfa(payload: PlatformMfaPayload): string {
    return this.jwt.sign(
      { sub: payload.sub, sv: payload.sv, stage: payload.stage },
      { secret: getEnv().PLATFORM_JWT_SECRET, audience: PLATFORM_MFA_AUDIENCE, expiresIn: PLATFORM_MFA_TOKEN_TTL_SECONDS, algorithm: 'HS256' },
    );
  }

  /** Throws on a bad signature, another audience (a full platform token included), expiry, or a malformed payload. */
  verifyMfa(token: string): PlatformMfaPayload {
    const claims = this.jwt.verify<Record<string, unknown>>(token, {
      secret: getEnv().PLATFORM_JWT_SECRET,
      audience: PLATFORM_MFA_AUDIENCE,
      algorithms: ['HS256'],
    });
    if (typeof claims.sub !== 'string' || typeof claims.sv !== 'number' || (claims.stage !== 'verify' && claims.stage !== 'enroll')) {
      throw new Error('malformed platform MFA token');
    }
    return { sub: claims.sub, sv: claims.sv, stage: claims.stage };
  }
}
