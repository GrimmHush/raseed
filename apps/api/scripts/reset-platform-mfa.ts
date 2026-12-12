import { emailField, platformAdminCreateSchema, type PlatformAuditAction } from '@raseed/shared';
import { AccountLockService } from '../src/auth/account-lock.service';
import { createBreachedPasswordChecker, type BreachedPasswordChecker } from '../src/auth/breached-password/breached-password.checker';
import { PasswordService } from '../src/auth/password.service';
import { PgThrottlerStorage } from '../src/auth/pg-throttler.storage';
import { getEnv } from '../src/config/env';
import { resolvePassword } from './password-input';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * M10 gap 7 (Ruling M10-c): the lost-device way back for a platform admin, and the way to unlock an admin who is
 * being kept locked out (Ruling R8). Run with production database access (docs/runbooks/platform-mfa.md):
 *
 *   pnpm --filter @raseed/api platform:reset-mfa --email ops@example.com
 *   PLATFORM_ADMIN_PASSWORD='…' pnpm --filter @raseed/api platform:reset-mfa --email ops@example.com
 *   printf '%s\n' "$PW" | pnpm --filter @raseed/api platform:reset-mfa --email ops@example.com --password-stdin
 *
 * With a password given (Ruling R15; on stdin with --password-stdin, Ruling M11-j, or in PLATFORM_ADMIN_PASSWORD, never both), the admin's password is replaced too, in the same statement: the
 * create-admin rule (12 to 128 characters) and the same breached-password check, a breached one refused with
 * nothing changed. The password never comes from argv (argv is visible to every process on the
 * host and lands in shell history).
 *
 * It clears every MFA column (secret, pending secret, enrolment time, last step, recovery codes), bumps
 * `sessionVersion` so every token the admin holds dies, clears the admin's per-account sign-in count, and audits
 * PLATFORM_MFA_RESET with a null admin id (no admin acted) and `details.via = 'cli'`. The next sign-in enrols again.
 * The services are constructed by hand, as in create-platform-admin.ts (tsx emits no decorator metadata).
 */

/** The platform audit code this script writes. A constant, so the web's tenant audit-label scanner does not read it. */
const MFA_RESET: PlatformAuditAction = 'PLATFORM_MFA_RESET';

export interface ResetPlatformMfaDeps {
  directory: PlatformDirectoryService;
  accountLock: AccountLockService;
  passwords: PasswordService;
  breached: BreachedPasswordChecker;
}

/**
 * Resets one admin's MFA by email, and their password when `newPassword` is given. Throws with a plain message for
 * an invalid or unknown email, or an invalid or breached password; a refusal changes nothing.
 */
export async function resetPlatformMfa(
  rawEmail: string,
  deps: ResetPlatformMfaDeps,
  newPassword?: string,
): Promise<{ id: string; email: string; passwordChanged: boolean }> {
  const parsed = emailField.safeParse(rawEmail);
  if (!parsed.success) throw new Error('invalid input: email');
  const email = parsed.data;
  let passwordHash: string | null = null;
  if (newPassword !== undefined) {
    if (!platformAdminCreateSchema.shape.password.safeParse(newPassword).success) {
      throw new Error('invalid input: PLATFORM_ADMIN_PASSWORD must be 12 to 128 characters');
    }
    // M10 gap 10 (Ruling M10-f): the same breached-password rule as create-platform-admin.
    if (await deps.breached.isBreached(newPassword)) {
      throw new Error('this password has appeared in a known data breach; choose a different one');
    }
    passwordHash = await deps.passwords.hash(newPassword);
  }
  const reset = await deps.directory.resetMfa(email, passwordHash);
  if (!reset) throw new Error(`no platform admin with email ${email}`);
  await deps.accountLock.clear(deps.accountLock.keyFor('platform', reset.id, ''));
  // The reset admin's id goes in `details`, never the email: the row's admin column names who ACTED, and nobody did.
  await deps.directory.recordPlatformAudit({
    platformAdminId: null,
    action: MFA_RESET,
    details: { via: 'cli', resetAdminId: reset.id, passwordChanged: passwordHash !== null },
  });
  return { id: reset.id, email, passwordChanged: passwordHash !== null };
}

/** `--email x` (or `--email=x`). */
export function parseArgs(argv: string[]): { email?: string; passwordStdin: boolean } {
  const passwordStdin = argv.includes('--password-stdin');
  for (let i = 0; i < argv.length; i++) {
    const m = /^--email(?:=(.*))?$/.exec(argv[i]!);
    if (m) return { email: m[1] ?? argv[i + 1], passwordStdin };
  }
  return { passwordStdin };
}

async function main(): Promise<void> {
  const { email, passwordStdin } = parseArgs(process.argv.slice(2));
  if (!email) throw new Error('usage: platform:reset-mfa --email <email> [--password-stdin]  (optional new password on stdin, or in PLATFORM_ADMIN_PASSWORD)');
  // Empty env counts as unset, so `PLATFORM_ADMIN_PASSWORD= …` cannot be mistaken for a password.
  const newPassword = await resolvePassword({ passwordStdin, envValue: process.env.PLATFORM_ADMIN_PASSWORD, stdin: process.stdin });
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const accountLock = new AccountLockService(new PgThrottlerStorage(prisma));
    const breached = createBreachedPasswordChecker(getEnv().BREACHED_PASSWORD_CHECK, { warn: (line) => console.warn(JSON.stringify(line)) });
    const reset = await resetPlatformMfa(
      email,
      { directory: new PlatformDirectoryService(prisma), accountLock, passwords: new PasswordService(), breached },
      newPassword,
    );
    console.log(
      `platform admin MFA reset: ${reset.email} (${reset.id})${reset.passwordChanged ? ', password replaced' : ''}. Their next sign-in enrols a new authenticator.`,
    );
  } finally {
    await prisma.onModuleDestroy();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
