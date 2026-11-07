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
    const start = process.hrtime.bigint();
    await service.verify(hash, 'wrong horse battery');
    const real = Number(process.hrtime.bigint() - start);

    // The first call also computes the cached dummy HASH, which alone costs about
    // a real verify. Warm it, then time the second call so only the verify is
    // measured; otherwise a no-op verify would still pass.
    await service.dummyVerify('anything at all');
    const dummyStart = process.hrtime.bigint();
    await service.dummyVerify('anything at all');
    const dummy = Number(process.hrtime.bigint() - dummyStart);
    process.stderr.write(`dummy verify (warm) ${(dummy / 1e6).toFixed(1)} ms vs real verify ${(real / 1e6).toFixed(1)} ms\n`);

    // Same order of magnitude is enough; exact parity is not achievable.
    expect(dummy).toBeGreaterThan(real / 5);
  }, 20_000);
});
