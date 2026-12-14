import { JwtService } from '@nestjs/jwt';
import { MFA_TOKEN_AUDIENCE, TOKEN_AUDIENCE, TOKEN_ISSUER, TokenService } from './token.service';

const env = {
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  JWT_ACCESS_TTL: 900,
  JWT_REFRESH_TTL: 2_592_000,
};

const payload = {
  sub: 'user-1',
  cid: 'company-1',
  role: 'MANAGEMENT' as const,
  hpid: null,
  sv: 3,
  did: 'device-1',
};

const refreshInput = { sub: 'user-1', cid: 'company-1', sv: 3, did: 'device-1' };

describe('TokenService', () => {
  const service = new TokenService(new JwtService(), env as never);

  it('round-trips an access token', () => {
    expect(service.verifyAccess(service.signAccess(payload))).toMatchObject(payload);
  });

  it('round-trips a refresh token', () => {
    const token = service.signRefresh(refreshInput);
    expect(service.verifyRefresh(token)).toMatchObject({ ...refreshInput, typ: 'refresh' });
  });

  it('refuses a refresh token presented as an access token', () => {
    const refresh = service.signRefresh(refreshInput);
    expect(() => service.verifyAccess(refresh)).toThrow();
  });

  it('refuses an access token presented as a refresh token', () => {
    expect(() => service.verifyRefresh(service.signAccess(payload))).toThrow();
  });

  it('refuses a token signed with a different HMAC algorithm', () => {
    const forged = new JwtService().sign(payload, { secret: env.JWT_ACCESS_SECRET, algorithm: 'HS512' });
    expect(() => service.verifyAccess(forged)).toThrow();
    const forgedRefresh = new JwtService().sign(
      { ...refreshInput, typ: 'refresh' },
      { secret: env.JWT_REFRESH_SECRET, algorithm: 'HS384' },
    );
    expect(() => service.verifyRefresh(forgedRefresh)).toThrow();
  });

  it('refuses a tampered token', () => {
    const token = service.signAccess(payload);
    const tampered = `${token.slice(0, -2)}xy`;
    expect(() => service.verifyAccess(tampered)).toThrow();
  });

  it('carries the session version and device id, which bind the session', () => {
    const decoded = service.verifyAccess(service.signAccess(payload));
    expect(decoded.sv).toBe(3);
    expect(decoded.did).toBe('device-1');
  });
  // ---- M14 (Ruling M14-d, D-108): iss, aud and typ, verified strictly on access tokens ----

  /** An access token valid in every claim, with `overrides` applied: each case breaks exactly one thing. */
  const accessClaims = { ...payload, typ: 'access', iss: 'raseed-api', aud: 'raseed' };
  const signRawAccess = (overrides: Record<string, unknown> = {}, expiresIn: number = 60, secret = env.JWT_ACCESS_SECRET) =>
    new JwtService().sign({ ...accessClaims, ...overrides }, { secret, expiresIn });
  const refreshClaims = { ...refreshInput, typ: 'refresh', iss: 'raseed-api', aud: 'raseed' };
  const signRawRefresh = (overrides: Record<string, unknown> = {}, expiresIn: number = 60, secret = env.JWT_REFRESH_SECRET) =>
    new JwtService().sign({ ...refreshClaims, ...overrides }, { secret, expiresIn });
  /** `alg: none`, built by hand: an unsigned token carrying otherwise perfect claims. */
  const unsigned = (claims: Record<string, unknown>) => {
    const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    return `${part({ alg: 'none', typ: 'JWT' })}.${part({ ...claims, iat: now, exp: now + 60 })}.`;
  };

  it('signs both kinds with the issuer raseed-api and the audience raseed', () => {
    expect([TOKEN_ISSUER, TOKEN_AUDIENCE]).toEqual(['raseed-api', 'raseed']);
    const jwt = new JwtService();
    expect(jwt.decode(service.signAccess(payload))).toMatchObject({ iss: 'raseed-api', aud: 'raseed', typ: 'access' });
    expect(jwt.decode(service.signRefresh(refreshInput))).toMatchObject({ iss: 'raseed-api', aud: 'raseed', typ: 'refresh' });
  });

  it('accepts a hand-built access token with every claim right (the control for the refusals below)', () => {
    expect(service.verifyAccess(signRawAccess())).toMatchObject(payload);
  });

  it('refuses an expired access token', () => {
    expect(() => service.verifyAccess(signRawAccess({}, -1))).toThrow(/expired/);
  });

  it('refuses an access token with alg none, or signed with another secret', () => {
    expect(() => service.verifyAccess(unsigned(accessClaims))).toThrow();
    expect(() => service.verifyAccess(signRawAccess({}, 60, 'c'.repeat(32)))).toThrow(/signature/);
  });

  it('refuses an access token with the wrong issuer, or none', () => {
    expect(() => service.verifyAccess(signRawAccess({ iss: 'raseed-platform' }))).toThrow(/issuer/);
    expect(() => service.verifyAccess(signRawAccess({ iss: undefined }))).toThrow(/issuer/);
  });

  it('refuses an access token with the wrong audience, an extra audience, or none (Task 7: an MFA challenge is not access)', () => {
    expect(() => service.verifyAccess(signRawAccess({ aud: 'raseed-tenant-mfa' }))).toThrow(/audience/);
    expect(() => service.verifyAccess(signRawAccess({ aud: ['raseed', 'raseed-tenant-mfa'] }))).toThrow(/audience/);
    expect(() => service.verifyAccess(signRawAccess({ aud: undefined }))).toThrow(/audience/);
  });

  it('refuses an access token whose typ is not access, or is missing', () => {
    expect(() => service.verifyAccess(signRawAccess({ typ: 'mfa' }))).toThrow(/typ/);
    expect(() => service.verifyAccess(signRawAccess({ typ: undefined }))).toThrow(/typ/);
  });

  it('accepts a hand-built refresh token with every claim right (the control)', () => {
    expect(service.verifyRefresh(signRawRefresh())).toMatchObject(refreshInput);
  });

  it('refuses an expired refresh token', () => {
    expect(() => service.verifyRefresh(signRawRefresh({}, -1))).toThrow(/expired/);
  });

  it('refuses a refresh token with alg none, or signed with another secret', () => {
    expect(() => service.verifyRefresh(unsigned(refreshClaims))).toThrow();
    expect(() => service.verifyRefresh(signRawRefresh({}, 60, 'c'.repeat(32)))).toThrow(/signature/);
  });

  it('refuses a refresh token that carries a wrong issuer or audience, or only one of the two', () => {
    expect(() => service.verifyRefresh(signRawRefresh({ iss: 'raseed-platform' }))).toThrow(/issuer/);
    expect(() => service.verifyRefresh(signRawRefresh({ aud: 'raseed-tenant-mfa' }))).toThrow(/audience/);
    expect(() => service.verifyRefresh(signRawRefresh({ iss: undefined }))).toThrow(/issuer/);
    expect(() => service.verifyRefresh(signRawRefresh({ aud: undefined }))).toThrow(/audience/);
  });

  it('still accepts a claim-less refresh token from before M14 (no iss, no aud) until 2027-01-13', () => {
    const old = signRawRefresh({ iss: undefined, aud: undefined });
    expect(new JwtService().decode(old)).not.toHaveProperty('aud');
    expect(service.verifyRefresh(old)).toMatchObject(refreshInput);
  });

  describe('MFA challenge (M14, D-110)', () => {
    const challenge = { sub: 'user-1', cid: 'company-1', sv: 3, did: 'device-1' };

    it('round-trips, with typ mfa, the MFA audience and the issuer', () => {
      const token = service.signMfa(challenge);
      expect(service.verifyMfa(token)).toEqual(challenge);
      expect(new JwtService().decode(token)).toMatchObject({ typ: 'mfa', aud: MFA_TOKEN_AUDIENCE, iss: TOKEN_ISSUER });
    });

    it('lives five minutes', () => {
      const claims = new JwtService().decode(service.signMfa(challenge)) as { iat: number; exp: number };
      expect(claims.exp - claims.iat).toBe(300);
    });

    it('is not an access token, and an access token or a refresh token is not a challenge', () => {
      expect(() => service.verifyAccess(service.signMfa(challenge))).toThrow();
      expect(() => service.verifyMfa(service.signAccess(payload))).toThrow();
      expect(() => service.verifyMfa(service.signRefresh(refreshInput))).toThrow();
    });

    it('refuses typ mfa under the access audience, and the MFA audience without typ mfa', () => {
      const jwt = new JwtService();
      const sign = (claims: object, audience: string) =>
        jwt.sign({ ...challenge, ...claims }, { secret: env.JWT_ACCESS_SECRET, issuer: TOKEN_ISSUER, audience, expiresIn: 60 });
      expect(() => service.verifyMfa(sign({ typ: 'mfa' }, TOKEN_AUDIENCE))).toThrow();
      expect(() => service.verifyMfa(sign({ typ: 'access' }, MFA_TOKEN_AUDIENCE))).toThrow(/typ/);
      expect(() => service.verifyAccess(sign({ typ: 'mfa' }, TOKEN_AUDIENCE))).toThrow(/typ/);
    });

    it('refuses an expired challenge and malformed claims', () => {
      const jwt = new JwtService();
      const expired = jwt.sign(
        { ...challenge, typ: 'mfa', iat: Math.floor(Date.now() / 1000) - 600, exp: Math.floor(Date.now() / 1000) - 300 },
        { secret: env.JWT_ACCESS_SECRET, issuer: TOKEN_ISSUER, audience: MFA_TOKEN_AUDIENCE },
      );
      expect(() => service.verifyMfa(expired)).toThrow(/expired/);
      const malformed = jwt.sign(
        { ...challenge, sv: '3', typ: 'mfa' },
        { secret: env.JWT_ACCESS_SECRET, issuer: TOKEN_ISSUER, audience: MFA_TOKEN_AUDIENCE, expiresIn: 60 },
      );
      expect(() => service.verifyMfa(malformed)).toThrow(/malformed/);
    });
  });
});
