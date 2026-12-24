import { base32Decode, base32Encode, generateSecret, otpauthUri, TENANT_TOTP_ISSUER, totpAt, verifyTotp } from './totp';

// RFC 6238 appendix B, SHA1: the ASCII secret "12345678901234567890", 8 digits.
const rfc = Buffer.from('12345678901234567890', 'ascii');
const stepOf = (unixSeconds: number): bigint => BigInt(Math.floor(unixSeconds / 30));

describe('totpAt', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1234567890, '89005924'],
  ])('matches the RFC 6238 vector at T=%i', (t, expected) => {
    expect(totpAt(rfc, stepOf(t), 8)).toBe(expected);
  });

  it('defaults to 6 digits, the low digits of the 8-digit code', () => {
    expect(totpAt(rfc, stepOf(59))).toBe('287082');
  });
});

describe('verifyTotp', () => {
  const secret = generateSecret();
  const now = 1_700_000_000_000;
  const cur = BigInt(Math.floor(now / 30_000));

  it('accepts the current step and returns it', () => {
    expect(verifyTotp(secret, totpAt(secret, cur), now, null)).toEqual({ ok: true, step: cur });
  });

  it.each([-1n, 1n])('accepts a step %i away', (d) => {
    expect(verifyTotp(secret, totpAt(secret, cur + d), now, null)).toEqual({ ok: true, step: cur + d });
  });

  it.each([-2n, 2n])('refuses a step %i away', (d) => {
    expect(verifyTotp(secret, totpAt(secret, cur + d), now, null).ok).toBe(false);
  });

  it('refuses a replay at the same step, and any earlier step', () => {
    const code = totpAt(secret, cur);
    expect(verifyTotp(secret, code, now, cur).ok).toBe(false);
    expect(verifyTotp(secret, totpAt(secret, cur - 1n), now, cur).ok).toBe(false);
  });

  it('accepts a later step than the last one used', () => {
    expect(verifyTotp(secret, totpAt(secret, cur + 1n), now, cur)).toEqual({ ok: true, step: cur + 1n });
  });

  it('refuses a wrong code and anything that is not six digits', () => {
    const right = totpAt(secret, cur);
    const wrong = right === '000000' ? '000001' : '000000';
    expect(verifyTotp(secret, wrong, now, null).ok).toBe(false);
    for (const bad of ['', '12345', '1234567', 'abcdef', ` ${right}`]) expect(verifyTotp(secret, bad, now, null).ok).toBe(false);
  });
});

describe('base32Decode', () => {
  it('inverts base32Encode, ignoring case, spaces and padding', () => {
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    expect(base32Decode('mzxw 6ytb oi==').toString()).toBe('foobar');
    const secret = generateSecret();
    expect(base32Decode(base32Encode(secret)).equals(secret)).toBe(true);
  });

  it('refuses a character outside the alphabet', () => {
    expect(() => base32Decode('MZXW1')).toThrow('Invalid base32');
  });
});

describe('base32Encode and otpauthUri', () => {
  it('encodes the RFC 4648 vectors', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Encode(Buffer.from('fooba'))).toBe('MZXW6YTB');
    expect(base32Encode(Buffer.from('f'))).toBe('MY');
  });

  it('generates 20-byte secrets', () => {
    expect(generateSecret()).toHaveLength(20);
    expect(base32Encode(generateSecret())).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('builds the provisioning URI', () => {
    const uri = new URL(otpauthUri('MZXW6YTB', 'ops+a@example.com'));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe('/Raseed Stock Platform:ops+a@example.com');
    expect(uri.searchParams.get('secret')).toBe('MZXW6YTB');
    expect(uri.searchParams.get('issuer')).toBe('Raseed Stock Platform');
    expect(uri.searchParams.get('algorithm')).toBe('SHA1');
    expect(uri.searchParams.get('digits')).toBe('6');
    expect(uri.searchParams.get('period')).toBe('30');
  });

  it('names the tenant issuer when given one (D-110)', () => {
    const uri = new URL(otpauthUri('MZXW6YTB', 'keeper@example.com', TENANT_TOTP_ISSUER));
    expect(decodeURIComponent(uri.pathname)).toBe('/Raseed Stock:keeper@example.com');
    expect(uri.searchParams.get('issuer')).toBe('Raseed Stock');
  });
});
