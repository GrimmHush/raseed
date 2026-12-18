import { platformAdminCreateSchema, type PlatformAuditAction } from '@raseed/shared';
import { createBreachedPasswordChecker, type BreachedPasswordChecker } from '../src/auth/breached-password/breached-password.checker';
import { safeTrace } from '../src/common/errors/safe-error';
import { getEnv } from '../src/config/env';
import { PasswordService } from '../src/auth/password.service';
import { resolvePassword } from './password-input';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * D-053: the only way a platform admin is created. There is no signup route.
 *
 *   PLATFORM_ADMIN_PASSWORD='…' pnpm --filter @raseed/api platform:create-admin --email ops@example.com --name "Ops"
 *
 *   printf '%s\n' "$PW" | pnpm --filter @raseed/api platform:create-admin --email ops@example.com --name "Ops" --password-stdin
 *
 * The password comes from stdin (--password-stdin, one line) or the environment, never argv (argv is visible to every process on the host and lands
 * in shell history). The row is written through PlatformDirectoryService, the sole reader of the platform
 * client (D-055), on PLATFORM_DATABASE_URL, after PrismaService's own boot guard has checked every connection
 * as it does for the API. The services are constructed by hand, not by Nest: tsx (esbuild) emits no decorator
 * metadata, so Nest's constructor injection cannot resolve them here.
 *
 * M19 (T5, audit-24 row 30, ruling M19-f, D-181): the new admin is recorded in the platform trail as
 * PLATFORM_ADMIN_CREATED (null admin id, `details: { via: 'cli', targetAdminId }`; never the email or the name), through
 * `recordPlatformAuditStrict`. A failed write is not swallowed: the admin exists, and the command exits 1 saying so.
 */

/** The platform audit code this script writes. A constant, so the web's tenant audit-label scanner does not read it. */
const ADMIN_CREATED: PlatformAuditAction = 'PLATFORM_ADMIN_CREATED';

export interface CreatePlatformAdminDeps {
  directory: PlatformDirectoryService;
  passwords: PasswordService;
  breached: BreachedPasswordChecker;
}

/** Validates, refuses a taken email, hashes with argon2id, inserts. Throws with a plain message on refusal. */
export async function createPlatformAdmin(
  raw: { email: string; name: string; password: string },
  deps: CreatePlatformAdminDeps,
): Promise<{ id: string; email: string }> {
  const parsed = platformAdminCreateSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`invalid input: ${fields}`);
  }
  const input = parsed.data;
  if (await deps.directory.findAdmin({ email: input.email })) throw new Error(`a platform admin with email ${input.email} already exists`);
  // M10 gap 10 (Ruling M10-f): the same breached-password rule as every other place a password is chosen.
  if (await deps.breached.isBreached(input.password)) {
    throw new Error('this password has appeared in a known data breach; choose a different one');
  }
  const passwordHash = await deps.passwords.hash(input.password);
  // ON CONFLICT DO NOTHING: a concurrent run with the same email is refused here, not by a P2002 (D-004).
  const { created } = await deps.directory.createAdmin({ email: input.email, name: input.name, passwordHash });
  if (!created) throw new Error(`a platform admin with email ${input.email} already exists`);
  const row = await deps.directory.findAdmin({ email: input.email });
  if (!row) throw new Error('the platform admin was not found after it was created');
  try {
    await deps.directory.recordPlatformAuditStrict({ platformAdminId: null, action: ADMIN_CREATED, details: { via: 'cli', targetAdminId: row.id } });
  } catch (error) {
    // M19-f: the row is committed and the trail is not; say so, never a plain success.
    throw new Error(`platform admin ${row.id} was created, but the platform audit row was not written: ${safeTrace(error)}`);
  }
  return { id: row.id, email: row.email };
}

/** `--email x --name y` (or `--email=x`). */
export function parseArgs(argv: string[]): { email?: string; name?: string; passwordStdin: boolean } {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const m = /^--(email|name)(?:=(.*))?$/.exec(arg);
    if (!m) continue;
    const value = m[2] ?? argv[i + 1];
    if (m[2] === undefined) i++;
    if (value !== undefined) out[m[1]!] = value;
  }
  return { ...out, passwordStdin: argv.includes('--password-stdin') };
}

async function main(): Promise<void> {
  const { email, name, passwordStdin } = parseArgs(process.argv.slice(2));
  if (!email || !name) {
    throw new Error('usage: platform:create-admin --email <email> --name <name> [--password-stdin]  (password on stdin, or in PLATFORM_ADMIN_PASSWORD)');
  }
  const password = await resolvePassword({ passwordStdin, envValue: process.env.PLATFORM_ADMIN_PASSWORD, stdin: process.stdin });
  if (!password) throw new Error('the password must be given: --password-stdin, or PLATFORM_ADMIN_PASSWORD');
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const breached = createBreachedPasswordChecker(getEnv().BREACHED_PASSWORD_CHECK, { warn: (line) => console.warn(JSON.stringify(line)) });
    const created = await createPlatformAdmin(
      { email, name, password },
      { directory: new PlatformDirectoryService(prisma), passwords: new PasswordService(), breached },
    );
    console.log(`platform admin created: ${created.email} (${created.id})`);
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
