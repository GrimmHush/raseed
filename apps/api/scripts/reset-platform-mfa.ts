import { emailField, type PlatformAuditAction } from '@raseed/shared';
import { AccountLockService } from '../src/auth/account-lock.service';
import { PgThrottlerStorage } from '../src/auth/pg-throttler.storage';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * M10 gap 7 (Ruling M10-c): the lost-device way back for a platform admin, and the way to unlock an admin who is
 * being kept locked out (Ruling R8). Run with production database access (docs/runbooks/platform-mfa.md):
 *
 *   pnpm --filter @raseed/api platform:reset-mfa --email ops@example.com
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
}

/** Resets one admin's MFA by email. Throws with a plain message for an invalid or unknown email. */
export async function resetPlatformMfa(rawEmail: string, deps: ResetPlatformMfaDeps): Promise<{ id: string; email: string }> {
  const parsed = emailField.safeParse(rawEmail);
  if (!parsed.success) throw new Error('invalid input: email');
  const email = parsed.data;
  const reset = await deps.directory.resetMfa(email);
  if (!reset) throw new Error(`no platform admin with email ${email}`);
  await deps.accountLock.clear(deps.accountLock.keyFor('platform', reset.id, ''));
  // The reset admin's id goes in `details`, never the email: the row's admin column names who ACTED, and nobody did.
  await deps.directory.recordPlatformAudit({ platformAdminId: null, action: MFA_RESET, details: { via: 'cli', resetAdminId: reset.id } });
  return { id: reset.id, email };
}

/** `--email x` (or `--email=x`). */
export function parseArgs(argv: string[]): { email?: string } {
  for (let i = 0; i < argv.length; i++) {
    const m = /^--email(?:=(.*))?$/.exec(argv[i]!);
    if (m) return { email: m[1] ?? argv[i + 1] };
  }
  return {};
}

async function main(): Promise<void> {
  const { email } = parseArgs(process.argv.slice(2));
  if (!email) throw new Error('usage: platform:reset-mfa --email <email>');
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const accountLock = new AccountLockService(new PgThrottlerStorage(prisma));
    const reset = await resetPlatformMfa(email, { directory: new PlatformDirectoryService(prisma), accountLock });
    console.log(`platform admin MFA reset: ${reset.email} (${reset.id}). Their next sign-in enrols a new authenticator.`);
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
