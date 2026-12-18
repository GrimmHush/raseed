import type { BreachedPasswordChecker } from '../src/auth/breached-password/breached-password.checker';
import type { PasswordService } from '../src/auth/password.service';
import type { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { createPlatformAdmin } from './create-platform-admin';

/** M19 (T5, audit-24 row 30, ruling M19-f, D-181): a created admin is recorded in the platform trail, ids only. */
describe('createPlatformAdmin audit', () => {
  const id = '44444444-4444-4444-8444-444444444444';
  const input = { email: 'New.Ops@Example.com', name: 'New Ops', password: 'a long admin passphrase' };

  const stubs = (opts: { auditFails?: boolean; exists?: boolean } = {}) => {
    let created = false;
    const entries: unknown[] = [];
    const directory = {
      findAdmin: async ({ email }: { email: string }) => (opts.exists || created ? { id, email } : null),
      createAdmin: async () => {
        created = true;
        return { created: true };
      },
      recordPlatformAuditStrict: async (entry: unknown) => {
        if (opts.auditFails) throw new Error('platform db down');
        entries.push(entry);
      },
    } as unknown as PlatformDirectoryService;
    const passwords = { hash: async () => '$argon2id$stub' } as unknown as PasswordService;
    const breached: BreachedPasswordChecker = { isBreached: async () => false } as unknown as BreachedPasswordChecker;
    return { deps: { directory, passwords, breached }, entries };
  };

  it('writes PLATFORM_ADMIN_CREATED with the new id, and no email or name in details', async () => {
    const { deps, entries } = stubs();
    await expect(createPlatformAdmin(input, deps)).resolves.toEqual({ id, email: 'new.ops@example.com' });
    expect(entries).toEqual([{ platformAdminId: null, action: 'PLATFORM_ADMIN_CREATED', details: { via: 'cli', targetAdminId: id } }]);
    expect(JSON.stringify(entries)).not.toMatch(/example\.com|New Ops/i);
  });

  it('a refused duplicate writes no row', async () => {
    const { deps, entries } = stubs({ exists: true });
    await expect(createPlatformAdmin(input, deps)).rejects.toThrow(/already exists/);
    expect(entries).toEqual([]);
  });

  it('a failed audit write is not swallowed: it rejects and names the created admin', async () => {
    const { deps } = stubs({ auditFails: true });
    await expect(createPlatformAdmin(input, deps)).rejects.toThrow(`platform admin ${id} was created, but the platform audit row was not written`);
  });
});
