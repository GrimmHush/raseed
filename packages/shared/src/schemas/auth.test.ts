import { describe, expect, it } from 'vitest';
import {
  loginSchema,
  MFA_TOKEN_TTL_SECONDS,
  mfaDisableSchema,
  mfaEnrollConfirmSchema,
  mfaRecoveryCodesSchema,
  mfaRequiredDetailsSchema,
  mfaVerifySchema,
  signupSchema,
  verifyEmailSchema,
} from './auth';

const valid = {
  companyName: 'Nairobi Contractors Ltd',
  name: 'Saif',
  email: 'saif@example.com',
  password: 'correct horse battery',
  locale: 'ar' as const,
};

describe('signupSchema', () => {
  it('accepts a complete signup', () => {
    expect(signupSchema.parse(valid).email).toBe('saif@example.com');
  });

  it('lowercases and trims the email', () => {
    expect(signupSchema.parse({ ...valid, email: '  SAIF@Example.COM ' }).email).toBe('saif@example.com');
  });

  it('accepts an email together with a phone', () => {
    expect(signupSchema.parse({ ...valid, phone: '+254712345678' }).phone).toBe('+254712345678');
  });

  it('rejects a phone-only signup with EMAIL_REQUIRED (D-094)', () => {
    const { email, ...rest } = valid;
    expect(() => signupSchema.parse({ ...rest, phone: '+254712345678' })).toThrow(/EMAIL_REQUIRED/);
  });

  it('rejects a missing or blank email with EMAIL_REQUIRED on the email path', () => {
    const { email, ...rest } = valid;
    for (const input of [rest, { ...rest, email: undefined }, { ...rest, email: '   ' }, { ...rest, email: '' }]) {
      const r = signupSchema.safeParse(input);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues[0]).toMatchObject({ path: ['email'], message: 'EMAIL_REQUIRED' });
    }
  });

  it('keeps the format message for a malformed email, not EMAIL_REQUIRED', () => {
    const r = signupSchema.safeParse({ ...valid, email: 'not-an-email' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).not.toBe('EMAIL_REQUIRED');
  });

  it('rejects a password under 12 characters', () => {
    expect(() => signupSchema.parse({ ...valid, password: 'short1234' })).toThrow();
  });

  it('rejects a password over 128 characters', () => {
    // argon2 hashing cost scales with input; cap it rather than let it be a DoS vector.
    expect(() => signupSchema.parse({ ...valid, password: 'a'.repeat(129) })).toThrow();
  });

  it('rejects a blank company name', () => {
    expect(() => signupSchema.parse({ ...valid, companyName: '   ' })).toThrow();
  });

  it('defaults the locale to Arabic', () => {
    const { locale, ...rest } = valid;
    expect(signupSchema.parse(rest).locale).toBe('ar');
  });

  it('rejects an unsupported locale', () => {
    expect(() => signupSchema.parse({ ...valid, locale: 'fr' })).toThrow();
  });

  it('rejects a phone that is not E.164', () => {
    const { email, ...rest } = valid;
    expect(() => signupSchema.parse({ ...rest, phone: '0712 345 678' })).toThrow();
  });
});

describe('loginSchema', () => {
  it('accepts an email identifier and a device id', () => {
    const parsed = loginSchema.parse({
      identifier: 'saif@example.com',
      password: 'correct horse battery',
      deviceId: '7f1c2a9e-0b3d-4c5e-8a7b-9d0e1f2a3b4c',
    });
    expect(parsed.identifier).toBe('saif@example.com');
  });

  it('lowercases an email identifier but leaves a phone untouched', () => {
    expect(loginSchema.parse({ identifier: ' SAIF@EXAMPLE.COM ', password: 'x'.repeat(12), deviceId: 'd' }).identifier)
      .toBe('saif@example.com');
    expect(loginSchema.parse({ identifier: '+254712345678', password: 'x'.repeat(12), deviceId: 'd' }).identifier)
      .toBe('+254712345678');
  });

  it('requires a device id, because sessions are device-bound', () => {
    expect(() => loginSchema.parse({ identifier: 'saif@example.com', password: 'x'.repeat(12) })).toThrow();
  });
});

describe('verifyEmailSchema (M11 Task 4)', () => {
  it('accepts a link token and nothing else', () => {
    const token = 'A'.repeat(43);
    expect(verifyEmailSchema.parse({ token })).toEqual({ token });
    expect(verifyEmailSchema.safeParse({ token: 'short' }).success).toBe(false);
    expect(verifyEmailSchema.safeParse({ token: 'A'.repeat(101) }).success).toBe(false);
    expect(verifyEmailSchema.safeParse({ token, userId: 'x' }).success).toBe(false);
  });
});

describe('tenant two-step sign-in schemas (M14, D-110)', () => {
  const mfaToken = 'a.b.c';

  it('verify takes exactly one of a code and a recovery code', () => {
    expect(mfaVerifySchema.parse({ mfaToken, code: '123 456' })).toEqual({ mfaToken, code: '123456' });
    expect(mfaVerifySchema.parse({ mfaToken, recoveryCode: ' abcde-fghij ' })).toEqual({ mfaToken, recoveryCode: 'abcde-fghij' });
    expect(mfaVerifySchema.safeParse({ mfaToken }).success).toBe(false);
    expect(mfaVerifySchema.safeParse({ mfaToken, code: '123456', recoveryCode: 'abcde-fghij' }).success).toBe(false);
    expect(mfaVerifySchema.safeParse({ mfaToken, code: '12345' }).success).toBe(false);
    expect(mfaVerifySchema.safeParse({ mfaToken: '', code: '123456' }).success).toBe(false);
    expect(mfaVerifySchema.safeParse({ mfaToken, code: '123456', extra: 1 }).success).toBe(false);
  });

  it('enrol confirm, disable and recovery-codes take a six-digit code; confirm and disable also the current password', () => {
    expect(mfaEnrollConfirmSchema.parse({ currentPassword: 'x', code: '654321' })).toEqual({ currentPassword: 'x', code: '654321' });
    expect(mfaEnrollConfirmSchema.safeParse({ code: '654321' }).success).toBe(false);
    expect(mfaRecoveryCodesSchema.safeParse({ code: 'abcdef' }).success).toBe(false);
    expect(mfaDisableSchema.parse({ currentPassword: 'x', code: '000000' })).toEqual({ currentPassword: 'x', code: '000000' });
    expect(mfaDisableSchema.safeParse({ code: '000000' }).success).toBe(false);
    expect(mfaRequiredDetailsSchema.parse({ mfaToken })).toEqual({ mfaToken });
    expect(MFA_TOKEN_TTL_SECONDS).toBe(300);
  });
});
