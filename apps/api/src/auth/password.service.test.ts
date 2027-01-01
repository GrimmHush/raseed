import argon2 from 'argon2';
import { Logger } from '@nestjs/common';
import { PasswordService } from './password.service';

describe('PasswordService', () => {
  const service = new PasswordService();

  it('produces an argon2id hash', async () => {
    const hash = await service.hash('correct horse battery');
    expect(hash.startsWith('$argon2id$')).toBe(true);
  });

  it('produces a different hash each time for the same password', async () => {
    const [a, b] = await Promise.all([service.hash('same password x'), service.hash('same password x')]);
    expect(a).not.toBe(b);
  });

  it('verifies a correct password', async () => {
    const hash = await service.hash('correct horse battery');
    await expect(service.verify(hash, 'correct horse battery')).resolves.toBe(true);
  });

  it('rejects an incorrect password', async () => {
    const hash = await service.hash('correct horse battery');
    await expect(service.verify(hash, 'wrong horse battery')).resolves.toBe(false);
  });

  it('returns false rather than throwing on a malformed hash', async () => {
    // A corrupted column value must not become a 500 on the login path.
    await expect(service.verify('not-a-hash', 'whatever12345')).resolves.toBe(false);
  });

  it('does not cache a failed dummy hash, so the next call retries', async () => {
    const fresh = new PasswordService();
    const spy = jest.spyOn(fresh, 'hash').mockRejectedValueOnce(new Error('boom'));
    await expect(fresh.dummyVerify('anything at all')).resolves.toBeUndefined();
    const start = process.hrtime.bigint();
    await fresh.dummyVerify('anything at all');
    expect(spy).toHaveBeenCalledTimes(2);
    // The retry did real hashing work rather than re-awaiting the rejection.
    expect(Number(process.hrtime.bigint() - start)).toBeGreaterThan(1_000_000);
  });

  it('spends at least a fifth of a real verify on a dummy verify, so it is not a short-circuit', async () => {
    const hash = await service.hash('correct horse battery');
    // The fastest of three: a busy machine only ever adds time, and one stall in a single sample failed this in CI.
    const fastest = async (run: () => Promise<unknown>): Promise<number> => {
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        const start = process.hrtime.bigint();
        await run();
        times.push(Number(process.hrtime.bigint() - start));
      }
      return Math.min(...times);
    };
    const real = await fastest(() => service.verify(hash, 'wrong horse battery'));

    // The first call also computes the cached dummy HASH, which alone costs about
    // a real verify. Warm it, then time later calls so only the verify is
    // measured; otherwise a no-op verify would still pass.
    await service.dummyVerify('anything at all');
    const dummy = await fastest(() => service.dummyVerify('anything at all'));
    process.stderr.write(`dummy verify (warm) ${(dummy / 1e6).toFixed(1)} ms vs real verify ${(real / 1e6).toFixed(1)} ms\n`);

    // Same order of magnitude is enough; exact parity is not achievable.
    expect(dummy).toBeGreaterThan(real / 5);
  }, 20_000);
  describe('M14-a (D-113): env-tunable cost and rehash on sign-in', () => {
    const saved = { m: process.env.ARGON2_MEMORY_KIB, t: process.env.ARGON2_TIME_COST };
    afterEach(() => {
      for (const [k, v] of [['ARGON2_MEMORY_KIB', saved.m], ['ARGON2_TIME_COST', saved.t]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    it('hashes with the OWASP minimum by default (19 MiB, t=2, p=1)', async () => {
      delete process.env.ARGON2_MEMORY_KIB;
      delete process.env.ARGON2_TIME_COST;
      const hash = await new PasswordService().hash('correct horse battery');
      expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    });

    it('honours ARGON2_MEMORY_KIB and ARGON2_TIME_COST', async () => {
      process.env.ARGON2_MEMORY_KIB = '32768';
      process.env.ARGON2_TIME_COST = '3';
      const hash = await new PasswordService().hash('correct horse battery');
      expect(hash).toMatch(/^\$argon2id\$v=19\$m=32768,t=3,p=1\$/);
    });

    it('refuses a cost below the floor rather than hashing weaker', async () => {
      process.env.ARGON2_MEMORY_KIB = '8192';
      await expect(new PasswordService().hash('correct horse battery')).rejects.toThrow(/ARGON2_MEMORY_KIB/);
    });

    it('needsRehash: a hash made with lower parameters than the current ones needs one; a current one does not', async () => {
      const weak = await argon2.hash('correct horse battery', { type: argon2.argon2id, memoryCost: 8192, timeCost: 1, parallelism: 1 });
      const current = await service.hash('correct horse battery');
      expect(service.needsRehash(weak)).toBe(true);
      expect(service.needsRehash(current)).toBe(false);
    });

    it('needsRehash: raising either parameter flags the hashes made before it', async () => {
      const before = await service.hash('correct horse battery');
      process.env.ARGON2_TIME_COST = '3';
      expect(new PasswordService().needsRehash(before)).toBe(true);
      delete process.env.ARGON2_TIME_COST;
      process.env.ARGON2_MEMORY_KIB = '32768';
      expect(new PasswordService().needsRehash(before)).toBe(true);
    });

    it('needsRehash: upgrades only, so a hash stronger than the current setting is kept (a lowered env never weakens it)', async () => {
      const strong = await argon2.hash('correct horse battery', { type: argon2.argon2id, memoryCost: 32_768, timeCost: 3, parallelism: 1 });
      expect(service.needsRehash(strong)).toBe(false);
    });

    it('needsRehash: an argon2i hash is replaced with argon2id', async () => {
      const i = await argon2.hash('correct horse battery', { type: argon2.argon2i, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
      expect(service.needsRehash(i)).toBe(true);
    });

    it('needsRehash: false, never a throw, for a malformed hash (the caller only asks after a successful verify)', () => {
      expect(service.needsRehash('not-a-hash')).toBe(false);
    });

    it('logs one boot line with the parameters and the measured time, and warms the dummy hash with that one hash', async () => {
      delete process.env.ARGON2_MEMORY_KIB;
      delete process.env.ARGON2_TIME_COST;
      const fresh = new PasswordService();
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const hash = jest.spyOn(fresh, 'hash');
      await fresh.onModuleInit();
      expect(hash).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledTimes(1);
      expect(String(log.mock.calls[0]![0])).toMatch(/^argon2id m=19456 KiB t=2 p=1: one hash took \d+ ms$/);
      await fresh.dummyVerify('anything at all');
      expect(hash).toHaveBeenCalledTimes(1);
      log.mockRestore();
    });

    it('does not fail boot when the timing hash fails, and the dummy hash is retried later', async () => {
      delete process.env.ARGON2_MEMORY_KIB;
      delete process.env.ARGON2_TIME_COST;
      const fresh = new PasswordService();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const hash = jest.spyOn(fresh, 'hash').mockRejectedValueOnce(new Error('boom'));
      await expect(fresh.onModuleInit()).resolves.toBeUndefined();
      await fresh.dummyVerify('anything at all');
      expect(hash).toHaveBeenCalledTimes(2);
      warn.mockRestore();
    });
  });
});
