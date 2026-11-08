import { Prisma } from '@prisma/client';
import type { SignupInput } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import type { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import type { AuditService } from '../audit/audit.service';
import type { PasswordService } from './password.service';
import type { TokenService } from './token.service';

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
    auth: {
      user: { findFirst },
      $transaction: jest.fn(() => {
        raced = true;
        return Promise.reject(txError);
      }),
    },
  } as unknown as PrismaService;
  const passwords = { hash: jest.fn().mockResolvedValue('hash') } as unknown as PasswordService;
  return { service: new AuthService(prisma, passwords, {} as TokenService, {} as AuditService), findFirst };
}

const base = { name: 'N', companyName: 'C', password: 'longenough-1', locale: 'en' } as const;
const emailOnly = { ...base, email: 'a@b.co' } as SignupInput;
const phoneOnly = { ...base, phone: '+201000000000' } as SignupInput;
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

  it('rethrows anything that is not a P2002', async () => {
    const boom = new Error('boom');
    const { service } = harness(boom);
    await expect(service.signup(emailOnly)).rejects.toBe(boom);
  });
});
