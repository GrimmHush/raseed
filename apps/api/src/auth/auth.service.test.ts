import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { LegalVersions, LoginInput, SignupInput } from '@raseed/shared';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import type { PrismaService } from '../prisma/prisma.service';
import { AccountLockedException, type AccountLockService } from './account-lock.service';
import { AuthService, EmailChangeMailError, emailChangeErrorClass, SHUTDOWN_DRAIN_MS } from './auth.service';
import type { AuditService } from '../audit/audit.service';
import type { PasswordService } from './password.service';
import type { TokenService } from './token.service';
import type { PgThrottlerStorage } from './pg-throttler.storage';
import type { BreachedPasswordRegistry } from './breached-password/breached-password.registry';
import type { EmailRegistry } from '../email/email.registry';
import type { LegalVersionsProvider } from './legal-versions';

/** No breach ever found: the checker has its own tests (breached-password.checker.test.ts, breached-password.e2e-spec.ts). */
const noBreach = { checker: () => ({ isBreached: async () => false }) } as unknown as BreachedPasswordRegistry;
/** M16-g, M17c (C3): acceptance switched off, as shipped (no `terms_versions` row). */
const legalOff = { current: async () => null } as unknown as LegalVersionsProvider;
/** No email provider: these tests never reach forgot-password. */
const noEmail = { provider: () => null } as unknown as EmailRegistry;

/** No account ever locked: the per-account limit has its own tests (account-lock.service.test.ts, auth-account-lock.e2e-spec.ts). */
const noLock = {
  keyFor: () => 'acct:user:id:x',
  reserveAttempt: jest.fn().mockResolvedValue(undefined),
  clear: jest.fn().mockResolvedValue(undefined),
} as unknown as AccountLockService;

/**
 * Postgres withholds the unique-violation DETAIL line from roles RLS applies to,
 * so Prisma reports meta.target as null for every P2002 this app can raise
 * (DECISIONS D-004). This is the shape the service really sees.
 */
const p2002 = (target: unknown = null): Prisma.PrismaClientKnownRequestError =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { modelName: 'User', target },
  });

interface Harness {
  service: AuthService;
  findFirst: jest.Mock;
}

function harness(txError: unknown, taken: { email?: boolean; phone?: boolean } = {}): Harness {
  // The pre-check must pass (nothing taken yet); only afterwards, in the re-probe,
  // does the racing winner become visible.
  let raced = false;
  const findFirst = jest.fn((args: { where: { email?: string; phone?: string } }) => {
    if (!raced) return Promise.resolve(null);
    if (args.where.email && taken.email) return Promise.resolve({ id: 'x' });
    if (args.where.phone && taken.phone) return Promise.resolve({ id: 'x' });
    return Promise.resolve(null);
  });
  const prisma = {
    unsafeCrossTenantAuth: {
      user: { findFirst },
      $transaction: jest.fn(() => {
        raced = true;
        return Promise.reject(txError);
      }),
    },
  } as unknown as PrismaService;
  const passwords = { hash: jest.fn().mockResolvedValue('hash') } as unknown as PasswordService;
  return { service: new AuthService(prisma, passwords, {} as TokenService, {} as AuditService, new Clock(), noEmail, noLock, noBreach, {} as PgThrottlerStorage, legalOff), findFirst };
}

const base = { name: 'N', companyName: 'C', password: 'longenough-1', locale: 'en' } as const;
const emailOnly = { ...base, email: 'a@b.co' } as SignupInput;
// Unreachable through the schema since D-094 (an email is required); the empty string keeps the mapping's
// phone-only branch covered, and is neither disposable nor keyed here (the transaction is mocked).
const phoneOnly = { ...base, email: '', phone: '+201000000000' } as SignupInput;
const both = { ...base, email: 'a@b.co', phone: '+201000000000' } as SignupInput;

const codeOf = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(DomainException);
  return (e as DomainException).code;
};

describe('AuthService.signup unique-violation mapping (meta.target is null)', () => {
  it('email only supplied -> EMAIL_TAKEN, with no probe needed', async () => {
    const { service, findFirst } = harness(p2002());
    expect(await codeOf(service.signup(emailOnly))).toBe('EMAIL_TAKEN');
    expect(findFirst).toHaveBeenCalledTimes(1); // the pre-check only
  });

  it('phone only supplied -> PHONE_TAKEN', async () => {
    const { service } = harness(p2002());
    expect(await codeOf(service.signup(phoneOnly))).toBe('PHONE_TAKEN');
  });

  it('both supplied, email collides -> EMAIL_TAKEN', async () => {
    const { service } = harness(p2002(), { email: true });
    expect(await codeOf(service.signup(both))).toBe('EMAIL_TAKEN');
  });

  it('both supplied, only phone collides -> PHONE_TAKEN', async () => {
    const { service } = harness(p2002(), { phone: true });
    expect(await codeOf(service.signup(both))).toBe('PHONE_TAKEN');
  });

  it('both supplied, probe inconclusive -> falls back to EMAIL_TAKEN', async () => {
    const { service } = harness(p2002());
    expect(await codeOf(service.signup(both))).toBe('EMAIL_TAKEN');
  });

  it('both supplied, probe throws -> falls back to EMAIL_TAKEN', async () => {
    const { service, findFirst } = harness(p2002());
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null); // pre-check
    findFirst.mockRejectedValue(new Error('db down'));
    expect(await codeOf(service.signup(both))).toBe('EMAIL_TAKEN');
  });

  it('still honours meta.target when present', async () => {
    const { service } = harness(p2002(['phone']));
    expect(await codeOf(service.signup(both))).toBe('PHONE_TAKEN');
  });

  it('D-095: a P2002 on companies.signupEmailKey is EMAIL_TAKEN, even with a phone supplied', async () => {
    const { service } = harness(p2002(['signupEmailKey']));
    expect(await codeOf(service.signup(both))).toBe('EMAIL_TAKEN');
  });

  it('rethrows anything that is not a P2002', async () => {
    const boom = new Error('boom');
    const { service } = harness(boom);
    await expect(service.signup(emailOnly)).rejects.toBe(boom);
  });
});

/**
 * D-009: the audit row for signup and login is written AFTER the auth transaction,
 * in its own tenant context, and a failure to write it must NOT fail the request --
 * a user who cannot log in because an audit insert failed is a worse outcome than a
 * missing audit row. That swallow is deliberate and invisible over HTTP (the
 * response is a 200 either way), so it is pinned here: it is exactly the kind of
 * thing a later refactor "fixes" back into a hard failure.
 */
describe('AuthService.signup disposable email (D-095)', () => {
  it('refuses a throwaway domain with 400 DISPOSABLE_EMAIL, before the breach check, the hash and any query', async () => {
    const { service, findFirst } = harness(new Error('never reached'));
    const isBreached = jest.fn().mockResolvedValue(false);
    const passwords = { hash: jest.fn() };
    Object.assign(service as unknown as Record<string, unknown>, {
      breached: { checker: () => ({ isBreached }) },
      passwords,
    });
    const e = await service.signup({ ...base, email: 'x@sub.mailinator.com' } as SignupInput).catch((err: unknown) => err);
    expect(e).toBeInstanceOf(DomainException);
    expect((e as DomainException).code).toBe('DISPOSABLE_EMAIL');
    expect((e as DomainException).getStatus()).toBe(400);
    expect(isBreached).not.toHaveBeenCalled();
    expect(passwords.hash).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
  });
});

describe('AuthService auth-event auditing (D-009)', () => {
  const company = { id: 'c0000000-0000-0000-0000-000000000001', name: 'C', defaultLocale: 'en', timezone: 'Africa/Nairobi' };
  const user = {
    id: 'u0000000-0000-0000-0000-000000000001',
    companyId: company.id,
    name: 'N',
    role: 'MANAGEMENT' as const,
    locale: 'en',
    homeProjectId: null,
    passwordHash: 'hash',
    active: true,
    sessionVersion: 1,
    company,
  };

  interface AuditHarness {
    service: AuthService;
    record: jest.Mock;
    runInTenant: jest.Mock;
    logged: jest.SpyInstance;
    db: { user: { update: jest.Mock; updateMany: jest.Mock } };
  }

  function auditHarness(options: { auditFails?: boolean | Error; noRunInTenant?: boolean; rehash?: 'fails' | number } = {}): AuditHarness {
    const failure = options.auditFails instanceof Error ? options.auditFails : new Error('permission denied for table audit_logs');
    const record = jest.fn(options.auditFails ? () => Promise.reject(failure) : () => Promise.resolve());
    const db = {
      user: {
        update: jest.fn().mockResolvedValue({ ...user, sessionVersion: 2 }),
        // M14-a: the hash upgrade's compare-and-set; `rehash` as a number is the count it reports.
        updateMany: jest.fn().mockResolvedValue({ count: typeof options.rehash === 'number' ? options.rehash : 1 }),
      },
    };
    const runInTenant = jest.fn((_ctx: unknown, fn: (db: unknown) => Promise<unknown>) => fn(db));

    const prisma = {
      ...(options.noRunInTenant ? {} : { runInTenant }),
      unsafeCrossTenantAuth: {
        // Two different reads go through this one mock. Login asks with
        // `include: { company: true }` and must find the account; signup's contact
        // pre-check asks with `select: { id: true }` and must find nothing, or it
        // returns EMAIL_TAKEN before it ever reaches the audit write.
        user: {
          findFirst: jest.fn((args: { include?: unknown }) =>
            Promise.resolve(args.include ? user : null),
          ),
        },
        $transaction: jest.fn().mockResolvedValue({ company, user }),
      },
    } as unknown as PrismaService;

    const passwords = {
      hash: options.rehash === 'fails' ? jest.fn().mockRejectedValue(new Error('argon2 out of memory')) : jest.fn().mockResolvedValue('new-hash'),
      verify: jest.fn().mockResolvedValue(true),
      needsRehash: jest.fn().mockReturnValue(options.rehash !== undefined),
      dummyVerify: jest.fn().mockResolvedValue(undefined),
    } as unknown as PasswordService;
    const tokens = {
      signAccess: jest.fn().mockReturnValue('access'),
      signRefresh: jest.fn().mockReturnValue('refresh'),
    } as unknown as TokenService;

    // Swallowed failures are logged at error level; silence it and assert on it.
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    return { service: new AuthService(prisma, passwords, tokens, { record } as unknown as AuditService, new Clock(), noEmail, noLock, noBreach, {} as PgThrottlerStorage, legalOff), record, runInTenant, logged, db };
  }

  const loginInput = { identifier: 'a@b.co', password: 'longenough-1', deviceId: 'device-a' } as LoginInput;
  const signupInput = { name: 'N', companyName: 'C', password: 'longenough-1', locale: 'en', email: 'a@b.co' } as SignupInput;

  it('audits a signup as COMPANY_CREATED, naming the three rows it created', async () => {
    const { service, record, runInTenant } = auditHarness();
    await expect(service.signup(signupInput, { ip: '1.2.3.4', requestId: 'req-1' })).resolves.toMatchObject({
      accessToken: 'access',
    });

    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]![0]).toMatchObject({
      action: 'COMPANY_CREATED',
      entity: 'Company',
      entityId: company.id,
      after: { companyId: company.id, userId: user.id, role: 'MANAGEMENT', planId: 'BASIC' },
    });
    // Written as the new company, with what only the request knows.
    expect(runInTenant.mock.calls[0]![0]).toMatchObject({
      companyId: company.id,
      userId: user.id,
      ip: '1.2.3.4',
      requestId: 'req-1',
    });
  });

  it('audits a login as USER_LOGGED_IN, in a SECOND transaction after the session bump', async () => {
    const { service, record, runInTenant } = auditHarness();
    await expect(service.login(loginInput, { ip: '1.2.3.4' })).resolves.toMatchObject({ accessToken: 'access' });

    // Two calls, not one: folding the audit insert into the transaction that bumps
    // sessionVersion would make an audit fault abort the login (a failed INSERT
    // aborts the enclosing Postgres transaction). Deliberately not atomic.
    expect(runInTenant).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]![0]).toMatchObject({
      action: 'USER_LOGGED_IN',
      entity: 'User',
      entityId: user.id,
    });
    expect(runInTenant.mock.calls[1]![0]).toMatchObject({ companyId: company.id, deviceId: 'device-a', ip: '1.2.3.4' });
  });

  it('M14-a (D-113): still logs the user in when the hash upgrade fails, and logs the loss without the password', async () => {
    const { service, logged, runInTenant } = auditHarness({ rehash: 'fails' });
    await expect(service.login(loginInput)).resolves.toMatchObject({ accessToken: 'access' });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]![0])).toContain('was not upgraded');
    expect(JSON.stringify(logged.mock.calls)).not.toContain(loginInput.password);
    // The session bind and the audit row still ran.
    expect(runInTenant).toHaveBeenCalledTimes(2);
  });

  it('M14-a (D-113): the upgrade is a compare-and-set on the hash that verified, and never touches sessionVersion', async () => {
    const { service, db } = auditHarness({ rehash: 1 });
    await expect(service.login(loginInput)).resolves.toMatchObject({ accessToken: 'access' });
    expect(db.user.updateMany).toHaveBeenCalledTimes(1);
    expect(db.user.updateMany).toHaveBeenCalledWith({ where: { id: user.id, passwordHash: user.passwordHash }, data: { passwordHash: 'new-hash' } });
  });

  it('M14-a: a compare-and-set that matched nothing (the password changed meanwhile) is a warning with the user id only', async () => {
    const warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = auditHarness({ rehash: 0 });
    await expect(service.login(loginInput)).resolves.toMatchObject({ accessToken: 'access' });
    expect(warned).toHaveBeenCalledTimes(1);
    expect(String(warned.mock.calls[0]![0])).toContain(`user ${user.id}`);
    expect(JSON.stringify(warned.mock.calls)).not.toContain(loginInput.password);
    expect(JSON.stringify(warned.mock.calls)).not.toContain('new-hash');
    warned.mockRestore();
  });

  it('still logs the user in when the audit insert fails, and logs the loss', async () => {
    const { service, logged } = auditHarness({ auditFails: true });
    await expect(service.login(loginInput)).resolves.toMatchObject({ accessToken: 'access' });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]![0]).toContain('USER_LOGGED_IN');
  });

  it('logs a Prisma failure as its class and code only, never the raw message (M9 safe errors)', async () => {
    const prismaError = Object.assign(
      new Error('Invalid `prisma.auditLog.create()` invocation:\n{ data: { after: { name: "Wanjiru Kamau", email: "w@k.co" } } }'),
      { name: 'PrismaClientKnownRequestError', code: 'P2003' },
    );
    const { service, logged } = auditHarness({ auditFails: prismaError });
    await expect(service.login(loginInput)).resolves.toMatchObject({ accessToken: 'access' });
    expect(logged).toHaveBeenCalledTimes(1);
    const trace = logged.mock.calls[0]![1] as string;
    expect(trace.startsWith('PrismaClientKnownRequestError: PrismaClientKnownRequestError code=P2003')).toBe(true);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Wanjiru|w@k\.co|prisma\.auditLog/);
  });

  it('still completes the signup when the audit insert fails, and logs the loss', async () => {
    const { service, logged } = auditHarness({ auditFails: true });
    await expect(service.signup(signupInput)).resolves.toMatchObject({ accessToken: 'access' });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]![0]).toContain('COMPANY_CREATED');
  });

  it('survives a SYNCHRONOUS failure opening the tenant context, not just a rejected promise', async () => {
    // The `try` must enclose the runInTenant CALL, not only the await: a throw on
    // the way in (a missing dependency, a context error) would otherwise escape and
    // turn an audit fault into a 500 on a successful login.
    const { service, logged } = auditHarness({ noRunInTenant: true });
    await expect(service.signup(signupInput)).resolves.toMatchObject({ accessToken: 'access' });
    expect(logged).toHaveBeenCalledTimes(1);
  });
});

describe('D-109 hardening (Task 6 fix round 1)', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const known = {
    id: 'u-1', companyId: 'c-1', role: 'STOREKEEPER', homeProjectId: null, email: 'k@b.co', locale: 'en', active: true,
    passwordHash: 'h', company: {},
  };
  const lockedService = (email: EmailRegistry) => {
    const prisma = {
      unsafeCrossTenantAuth: { user: { findFirst: jest.fn().mockResolvedValue(known) } },
      runInTenant: jest.fn().mockResolvedValue(undefined),
    } as unknown as PrismaService;
    const lock = {
      keyFor: () => 'acct:user:id:u-1',
      reserveAttempt: jest.fn().mockRejectedValue(new AccountLockedException(true)),
      clear: jest.fn(),
    } as unknown as AccountLockService;
    return new AuthService(prisma, {} as PasswordService, {} as TokenService, {} as AuditService, new Clock(), email, lock, noBreach, {} as PgThrottlerStorage, legalOff);
  };

  it('a lockout notice that throws synchronously still leaves the original 429 for a known account, and logs without PII', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const exploding = { provider: () => { throw new Error('provider exploded for k@b.co'); } } as unknown as EmailRegistry;
    const service = lockedService(exploding);
    const thrown = await service.login({ identifier: 'k@b.co', password: 'x', deviceId: 'd' } as LoginInput).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(AccountLockedException);
    expect((thrown as DomainException).getStatus()).toBe(429);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain('u-1');
    expect(String(error.mock.calls[0]![0])).not.toContain('k@b.co');
  });

  it('a refused-sign-in row that throws synchronously still leaves the 401 for a known account, and logs without PII (Task 7)', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const prisma = {
      unsafeCrossTenantAuth: { user: { findFirst: jest.fn().mockResolvedValue(known) } },
      runInTenant: jest.fn().mockResolvedValue(undefined),
    } as unknown as PrismaService;
    const lock = { keyFor: () => 'acct:user:id:u-1', reserveAttempt: jest.fn().mockResolvedValue(undefined), clear: jest.fn() } as unknown as AccountLockService;
    const passwords = { verify: jest.fn().mockResolvedValue(false) } as unknown as PasswordService;
    const service = new AuthService(prisma, passwords, {} as TokenService, {} as AuditService, new Clock(), noEmail, lock, noBreach, {} as PgThrottlerStorage, legalOff);
    (service as unknown as { inBackground(w: Promise<void>): void }).inBackground = () => {
      throw new Error('background tracking exploded for k@b.co');
    };
    expect(await codeOf(service.login({ identifier: 'k@b.co', password: 'wrong', deviceId: 'd' } as LoginInput))).toBe('INVALID_CREDENTIALS');
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain('USER_LOGIN_FAILED');
    expect(String(error.mock.calls[0]![0])).toContain('u-1');
    expect(String(error.mock.calls[0]![0])).not.toContain('k@b.co');
  });

  it('shutdown waits for in-flight sign-in rows, but never longer than SHUTDOWN_DRAIN_MS', async () => {
    jest.useFakeTimers();
    const service = lockedService(noEmail);
    (service as unknown as { inBackground(w: Promise<void>): void }).inBackground(new Promise<void>(() => undefined));
    let closed = false;
    const closing = service.drain().then(() => {
      closed = true;
    });
    await jest.advanceTimersByTimeAsync(SHUTDOWN_DRAIN_MS - 1);
    expect(closed).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await closing;
    expect(closed).toBe(true);
  });

  it('shutdown returns at once when nothing is in flight', async () => {
    jest.useFakeTimers();
    const service = lockedService(noEmail);
    let closed = false;
    const closing = service.drain().then(() => {
      closed = true;
    });
    await jest.advanceTimersByTimeAsync(0);
    await closing;
    expect(closed).toBe(true);
  });
});

describe('M16-g: Terms and Privacy acceptance at signup (LegalVersionsProvider)', () => {
  const versions: LegalVersions = { terms: '2027-01-01', privacy: '2027-01-02', termsNoticeFrom: '2027-01-01', termsEffectiveFrom: '2027-01-31', material: true };
  const createdAt = new Date('2027-01-15T09:30:00.123Z');

  function legalHarness(current: LegalVersions | null) {
    const userCreate = jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'u0000000-0000-0000-0000-000000000001', role: 'MANAGEMENT', homeProjectId: null, mustChangePassword: false, emailVerifiedAt: null, ...args.data }),
    );
    const companyCreate = jest.fn((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'c0000000-0000-0000-0000-000000000001', currency: 'KES', ...args.data }),
    );
    const acceptanceCreate = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { company: { create: companyCreate }, subscription: { create: jest.fn().mockResolvedValue({}) }, user: { create: userCreate }, termsAcceptance: { createMany: acceptanceCreate } };
    const transaction = jest.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx));
    const record = jest.fn().mockResolvedValue(undefined);
    const prisma = {
      runInTenant: jest.fn((_ctx: unknown, fn: () => Promise<unknown>) => fn()),
      unsafeCrossTenantAuth: { user: { findFirst: jest.fn().mockResolvedValue(null) }, $transaction: transaction },
    } as unknown as PrismaService;
    const passwords = { hash: jest.fn().mockResolvedValue('hash') } as unknown as PasswordService;
    const tokens = { signAccess: jest.fn().mockReturnValue('access'), signRefresh: jest.fn().mockReturnValue('refresh') } as unknown as TokenService;
    const clock = { now: () => createdAt } as Clock;
    const legal = { current: async () => current } as unknown as LegalVersionsProvider;
    const service = new AuthService(prisma, passwords, tokens, { record } as unknown as AuditService, clock, noEmail, noLock, noBreach, {} as PgThrottlerStorage, legal);
    return { service, transaction, passwords, userCreate, companyCreate, record, acceptanceCreate };
  }

  const input = { name: 'N', companyName: 'C', password: 'longenough-1', locale: 'en', email: 'a@b.co' } as SignupInput;
  const accepted = { ...input, acceptTerms: true, termsVersion: versions.terms, privacyVersion: versions.privacy } as SignupInput;

  it.each([
    ['no acceptTerms', input],
    ['acceptTerms false', { ...accepted, acceptTerms: false }],
    ['no termsVersion', { ...accepted, termsVersion: undefined }],
    ['an outdated termsVersion', { ...accepted, termsVersion: '2026-12-01' }],
    ['no privacyVersion', { ...accepted, privacyVersion: undefined }],
    ['an outdated privacyVersion', { ...accepted, privacyVersion: '2026-12-01' }],
  ])('while versions are set, %s is 422 TERMS_NOT_ACCEPTED and writes nothing', async (_label, body) => {
    const { service, transaction, passwords, record } = legalHarness(versions);
    const e = await service.signup(body as SignupInput).catch((err: unknown) => err);
    expect(e).toBeInstanceOf(DomainException);
    expect((e as DomainException).code).toBe('TERMS_NOT_ACCEPTED');
    expect((e as DomainException).getStatus()).toBe(422);
    expect(transaction).not.toHaveBeenCalled();
    expect(passwords.hash).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('while versions are set, acceptance stores both versions and termsAcceptedAt = the company createdAt, and audits TERMS_ACCEPTED', async () => {
    const { service, userCreate, companyCreate, record, acceptanceCreate } = legalHarness(versions);
    await expect(service.signup(accepted, { requestId: 'req-1', ip: '203.0.113.7' })).resolves.toMatchObject({ accessToken: 'access' });
    // M17c (T1, C5): the SIGNUP acceptance row, in the signup transaction, with the IP.
    expect(acceptanceCreate).toHaveBeenCalledTimes(1);
    expect(acceptanceCreate.mock.calls[0]![0]).toEqual({
      data: [{ companyId: 'c0000000-0000-0000-0000-000000000001', userId: 'u0000000-0000-0000-0000-000000000001', version: versions.terms, method: 'SIGNUP', acceptedAt: createdAt, ip: '203.0.113.7' }],
    });
    const companyData = companyCreate.mock.calls[0]![0].data;
    expect(userCreate.mock.calls[0]![0].data).toMatchObject({ termsVersion: versions.terms, privacyVersion: versions.privacy, termsAcceptedAt: companyData['createdAt'] });
    expect(companyData['createdAt']).toEqual(createdAt);
    expect(record.mock.calls.map((c: [{ action: string }]) => c[0].action)).toEqual(['COMPANY_CREATED', 'TERMS_ACCEPTED']);
    expect(record.mock.calls[1]![0]).toEqual({
      action: 'TERMS_ACCEPTED',
      entity: 'User',
      entityId: 'u0000000-0000-0000-0000-000000000001',
      after: { termsVersion: versions.terms, privacyVersion: versions.privacy, acceptedAt: createdAt.toISOString() },
    });
  });

  it('while off (no version published), ignores the fields: no columns written, no acceptance row, no TERMS_ACCEPTED row', async () => {
    const { service, userCreate, record, acceptanceCreate } = legalHarness(null);
    await expect(service.signup({ ...accepted, acceptTerms: false, termsVersion: 'anything' } as SignupInput)).resolves.toMatchObject({ accessToken: 'access' });
    const data = userCreate.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty('termsVersion');
    expect(data).not.toHaveProperty('termsAcceptedAt');
    expect(data).not.toHaveProperty('privacyVersion');
    expect(acceptanceCreate).not.toHaveBeenCalled();
    expect(record.mock.calls.map((c: [{ action: string }]) => c[0].action)).toEqual(['COMPANY_CREATED']);
  });
});

describe('M16 L26 (M16-i): a failed email send logs the error class only', () => {
  afterEach(() => jest.restoreAllMocks());

  const callOf = async (rejection: () => unknown) => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const service = new AuthService({} as PrismaService, {} as PasswordService, {} as TokenService, {} as AuditService, new Clock(), noEmail, noLock, noBreach, {} as PgThrottlerStorage, legalOff);
    service.deliver({ send: () => Promise.reject(rejection()) as Promise<void> }, { to: 'jane@example.co.ke', subject: 's', html: 'h', text: 't' }, 'verification', 'u-1', { requestId: 'req-1' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(error).toHaveBeenCalledTimes(1);
    return error.mock.calls[0]!.map(String).join(' ');
  };

  it('a provider error that quotes the recipient leaves no address in the log', async () => {
    const logged = await callOf(() => new Error('rejected recipient jane@example.co.ke'));
    expect(logged).not.toContain('@');
    expect(logged).not.toContain('jane');
    expect(logged).toContain('u-1');
    expect(logged).toContain('Error');
  });

  it('a send that rejects with a non-error that quotes the address logs no address either', async () => {
    expect(await callOf(() => 'bad address jane@example.co.ke')).not.toContain('@');
  });
});

/** What `fn` throws, or undefined when it returns. */
function thrownBy(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('M17 final review M2: an email change sends the old-address notice first, each send on its own', () => {
  afterEach(() => jest.restoreAllMocks());

  const db = {
    emailVerificationToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), create: jest.fn().mockResolvedValue({}) },
    company: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Acme Ltd' }) },
  };
  const target = { id: 'u-1', companyId: 'c-1', locale: 'en', active: true, email: 'new@example.co.ke', oldEmail: 'old@example.co.ke' };

  const prepared = async () => {
    const sent: string[] = [];
    const provider = { send: jest.fn((msg: { to: string }) => (sent.push(msg.to), Promise.resolve())) };
    const email = { provider: () => provider } as unknown as EmailRegistry;
    const service = new AuthService({} as PrismaService, {} as PasswordService, {} as TokenService, {} as AuditService, new Clock(), email, noLock, noBreach, {} as PgThrottlerStorage, legalOff);
    return { service, sent };
  };

  it('a throw building the new-address link still sends the anti-takeover notice, and logs no address', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, sent } = await prepared();
    jest.spyOn(service as unknown as { verifyLink: (t: string) => string }, 'verifyLink').mockImplementation(() => {
      throw new TypeError('bad url for new@example.co.ke');
    });
    const send = await service.prepareEmailChangeMail(db as never, target);
    // Thrown after both sends were tried, so the callers still see the failure, naming the send that failed (M18,
    // carry D2: the CLI says the notice went out and the link did not).
    const thrown = thrownBy(() => send!({ requestId: 'req-1' }));
    expect(thrown).toBeInstanceOf(EmailChangeMailError);
    expect(thrown).toMatchObject({ failed: ['verification'], errorClasses: ['TypeError'], sent: ['notice'] });
    expect(String((thrown as Error).message)).not.toContain('@');
    expect(emailChangeErrorClass(thrown)).toBe('verification TypeError');
    expect(sent).toEqual(['old@example.co.ke']);
    expect(error).toHaveBeenCalledTimes(1);
    const logged = error.mock.calls[0]!.map(String).join(' ');
    expect(logged).not.toContain('@');
    expect(logged).toContain('TypeError');
  });

  it('M18 (carry D2): a throw building the old-address notice names the notice only; the link still goes', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, sent } = await prepared();
    jest.spyOn(service as unknown as { verifyLink: (t: string) => string }, 'verifyLink').mockReturnValue('https://x.test/verify-email?token=t');
    const deliver = service.deliver.bind(service);
    jest.spyOn(service, 'deliver').mockImplementation((provider, msg, kind, userId, meta) => {
      if (kind === 'email changed notice') throw new RangeError(`no template for ${msg.to}`);
      deliver(provider, msg, kind, userId, meta);
    });
    const send = await service.prepareEmailChangeMail(db as never, target);
    const thrown = thrownBy(() => send!({ requestId: 'req-1' }));
    expect(thrown).toMatchObject({ failed: ['notice'], errorClasses: ['RangeError'], sent: ['verification'] });
    expect(sent).toEqual(['new@example.co.ke']);
  });

  it('M18 (carry D2): both throw: both named, in send order', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, sent } = await prepared();
    jest.spyOn(service as unknown as { verifyLink: (t: string) => string }, 'verifyLink').mockReturnValue('https://x.test/verify-email?token=t');
    jest.spyOn(service, 'deliver').mockImplementation((_provider, _msg, kind) => {
      throw kind === 'email changed notice' ? new RangeError('x') : new TypeError('y');
    });
    const send = await service.prepareEmailChangeMail(db as never, target);
    const thrown = thrownBy(() => send!({ requestId: 'req-1' }));
    expect(thrown).toMatchObject({ failed: ['notice', 'verification'], errorClasses: ['RangeError', 'TypeError'], sent: [] });
    expect(emailChangeErrorClass(thrown)).toBe('notice RangeError, verification TypeError');
    expect(sent).toEqual([]);
  });

  it('M18 (carry D2): any other error logs as its class', () => {
    expect(emailChangeErrorClass(new TypeError('a@b.c'))).toBe('TypeError');
    expect(emailChangeErrorClass('a@b.c')).toBe('error');
  });

  it('control: both sends, the old-address notice first', async () => {
    const { service, sent } = await prepared();
    jest.spyOn(service as unknown as { verifyLink: (t: string) => string }, 'verifyLink').mockReturnValue('https://x.test/verify-email?token=t');
    const send = await service.prepareEmailChangeMail(db as never, target);
    send!({ requestId: 'req-1' });
    expect(sent).toEqual(['old@example.co.ke', 'new@example.co.ke']);
  });
});
