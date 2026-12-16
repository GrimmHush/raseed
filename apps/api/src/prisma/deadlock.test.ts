import { isDeadlock } from './deadlock';
import { PrismaService } from './prisma.service';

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

describe('runInTenant retryOnDeadlock bound (final review M5)', () => {
  /** runInTenant on a stand-in whose every transaction dies of a deadlock; the third run stops a loop that never ends. */
  const runsFor = async (retryOnDeadlock: number): Promise<number> => {
    let runs = 0;
    const self = {
      logger: { warn: () => undefined },
      transactionOnce: () => {
        runs += 1;
        return runs >= 3 ? Promise.resolve('looped') : Promise.reject(Object.assign(new Error('deadlock detected'), { code: '40P01' }));
      },
    };
    await PrismaService.prototype.runInTenant.call(self as never, { companyId: 'c-1' } as never, async () => 'x', { retryOnDeadlock }).catch(() => undefined);
    return runs;
  };

  it('NaN (and any value below 1) is no retry: one run, the deadlock surfaces', async () => {
    expect(await runsFor(Number.NaN)).toBe(1);
    expect(await runsFor(0.5)).toBe(1);
    expect(await runsFor(-1)).toBe(1);
  });

  it('control: 1, or a larger value, retries exactly once', async () => {
    expect(await runsFor(1)).toBe(2);
    expect(await runsFor(5)).toBe(2);
  });
});
