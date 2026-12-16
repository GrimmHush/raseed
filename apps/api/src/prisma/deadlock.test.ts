import { isDeadlock } from './deadlock';

describe('isDeadlock (M17-n)', () => {
  it('recognises Prisma P2034, a raw query P2010 carrying 40P01, and Postgres 40P01 in the text', () => {
    expect(isDeadlock({ code: 'P2034' })).toBe(true);
    expect(isDeadlock({ code: '40P01' })).toBe(true);
    // As Prisma reports a deadlock inside $queryRaw (EntitlementsService.lockCompany), captured from a forced deadlock.
    expect(isDeadlock({ code: 'P2010', meta: { code: '40P01', message: 'deadlock detected' } })).toBe(true);
    expect(isDeadlock(new Error('Raw query failed. Code: `40P01`. Message: `ERROR: deadlock detected`'))).toBe(true);
  });

  it('nothing else: another SQLSTATE, another Prisma code, a plain error, null', () => {
    expect(isDeadlock({ code: 'P2010', meta: { code: '23505' } })).toBe(false);
    expect(isDeadlock({ code: 'P2002' })).toBe(false);
    expect(isDeadlock(new Error('unique constraint'))).toBe(false);
    expect(isDeadlock(null)).toBe(false);
    expect(isDeadlock(undefined)).toBe(false);
  });
});
