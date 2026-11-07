import { JwtService } from '@nestjs/jwt';
import { TokenService } from './token.service';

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
});
