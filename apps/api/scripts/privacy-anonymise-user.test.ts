import type { PrismaClient } from '@prisma/client';
import { anonymiseUser } from './privacy-anonymise-user';

/**
 * Carry D2 (M17 Task 10): the defensive "matched N users, not 1" refusal of `anonymiseUser`, without a database. The
 * owner client is a stand-in whose `$transaction` runs the callback on a fake transaction: the checks pass (a
 * storekeeper, no signup key, nothing anonymised before), and `user.updateMany` reports `matched` rows.
 */
function stubOwner(matched: number) {
  const companyId = '0b0e1d7e-5555-4555-8555-555555555555';
  const sqlOf = (strings: TemplateStringsArray) => strings.join('?');
  const tx = {
    $executeRaw: jest.fn(async (_strings: TemplateStringsArray, ..._values: unknown[]) => 0), // set_config and the text UPDATEs
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const sql = sqlOf(strings);
      if (/FROM companies/.test(sql)) return [{ id: companyId }];
      if (/current_user/.test(sql)) return [{ role: 'raseed_owner' }];
      if (/count\(\*\)/.test(sql)) return [{ n: 0 }];
      throw new Error(`unexpected query: ${sql}`);
    }),
    user: {
      findFirst: jest.fn(async () => ({ id: 'u1', role: 'STOREKEEPER', active: true, email: null, name: 'Someone' })),
      updateMany: jest.fn(async () => ({ count: matched })),
    },
    auditLog: { count: jest.fn(async () => 0), create: jest.fn(async () => ({ id: 'audit-1' })) },
    company: { findFirstOrThrow: jest.fn(async () => ({ signupEmailKey: null })) },
    subscription: { findFirst: jest.fn(async () => null) },
    userMfa: { count: jest.fn(async () => 0), deleteMany: jest.fn(async () => ({ count: 0 })) },
    passwordResetToken: { count: jest.fn(async () => 0), deleteMany: jest.fn(async () => ({ count: 0 })) },
    emailVerificationToken: { count: jest.fn(async () => 0), deleteMany: jest.fn(async () => ({ count: 0 })) },
    fieldDefinition: { findMany: jest.fn(async () => []) },
    importJob: { findMany: jest.fn(async () => []) },
  };
  const owner = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
  const go = () => anonymiseUser(owner, companyId, 'u1', { execute: true, companyDeletedNext: false }, 'hash', new Date('2027-01-01T00:00:00.000Z'));
  return { tx, go };
}

describe('carry D2: anonymiseUser refuses an update that does not match exactly one user', () => {
  it('positive control: with 1 matched, the stub reaches the text clearing and the audit row', async () => {
    const { tx, go } = stubOwner(1);
    await expect(go()).resolves.toMatchObject({ auditId: 'audit-1' });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw.mock.calls.some(([s]) => /^\s*UPDATE/.test((s as TemplateStringsArray).join('?')))).toBe(true);
  });

  it.each([0, 2])('%i matched: refused with the count, before the text is cleared or the audit row written', async (matched) => {
    const { tx, go } = stubOwner(matched);
    await expect(go()).rejects.toThrow(`refusing: the update matched ${matched} users, not 1; nothing was changed`);
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(tx.$executeRaw.mock.calls.some(([s]) => /^\s*UPDATE/.test((s as TemplateStringsArray).join('?')))).toBe(false);
  });
});
