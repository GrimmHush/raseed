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

  it('spends comparable time on a dummy verify, to hide whether the user exists', async () => {
    const hash = await service.hash('correct horse battery');
    const start = process.hrtime.bigint();
    await service.verify(hash, 'wrong horse battery');
    const real = Number(process.hrtime.bigint() - start);

    const dummyStart = process.hrtime.bigint();
    await service.dummyVerify('anything at all');
    const dummy = Number(process.hrtime.bigint() - dummyStart);

    // Same order of magnitude is enough; exact parity is not achievable.
    expect(dummy).toBeGreaterThan(real / 5);
  }, 20_000);
});
