import { emailField } from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../src/audit/audit.service';
import { AccountLockService } from '../src/auth/account-lock.service';
import { PgThrottlerStorage } from '../src/auth/pg-throttler.storage';
import { clearTenantMfa } from '../src/auth/tenant-mfa';
import { PrismaService } from '../src/prisma/prisma.service';
import { systemTenantContext } from '../src/tenancy/tenant-context';

/**
 * M14 (O1, Ruling M14-g, D-110): the operator's way back for a tenant user whose two-step sign-in cannot be reset by
 * a colleague: the company's only MANAGEMENT user lost their phone (a manager cannot reset their own; the route
 * refuses CANNOT_RESET_OWN_MFA). Run with production database access (docs/runbooks/platform-mfa.md):
 *
 *   pnpm --filter @raseed/api tenant:reset-mfa --company <company uuid> --email owner@example.com
 *
 * The company is named explicitly, so the work runs as an ordinary SYSTEM tenant context (systemTenantContext) under
 * RLS, as the app role: no cross-tenant client, and an email registered in another company is simply not found.
 * The operator confirms the person's identity and their company out of band first (the runbook).
 *
 * In one tenant transaction: the user's authenticator row goes, `mfaEnabled` clears, `sessionVersion` moves (every
 * session and outstanding challenge dies) and USER_MFA_RESET is written with a null actor (no company user acted) and
 * `after.via = 'cli'`. Then the user's failed sign-in count is cleared. The password is unchanged; no email is sent
 * (the operator is already talking to the person). The services are constructed by hand (tsx emits no decorator
 * metadata), as in reset-platform-mfa.ts.
 */

export interface ResetTenantMfaDeps {
  prisma: PrismaService;
  audit: AuditService;
  accountLock: AccountLockService;
}

/**
 * Resets one tenant user's two-step sign-in by company and email. Throws with a plain message for an invalid company
 * id or email, an unknown user (in that company), or a user without two-step sign-in; a refusal changes nothing.
 */
export async function resetTenantMfa(rawCompanyId: string, rawEmail: string, deps: ResetTenantMfaDeps): Promise<{ id: string; email: string }> {
  const companyId = z.string().uuid().safeParse(rawCompanyId);
  if (!companyId.success) throw new Error('invalid input: company must be a uuid');
  const email = emailField.safeParse(rawEmail);
  if (!email.success) throw new Error('invalid input: email');

  const id = await deps.prisma.runInTenant(systemTenantContext(companyId.data), async (db) => {
    const user = await db.user.findFirst({ where: { email: email.data }, select: { id: true, mfaEnabled: true } });
    if (!user) throw new Error(`no user with email ${email.data} in company ${companyId.data}`);
    if (!user.mfaEnabled) throw new Error(`two-step sign-in is not on for ${email.data}; nothing to reset`);
    await clearTenantMfa(db, user.id, { endSessions: true });
    await deps.audit.record({ action: 'USER_MFA_RESET', entity: 'User', entityId: user.id, actorId: null, after: { mfaEnabled: false, via: 'cli' } });
    return user.id;
  });
  await deps.accountLock.clear(deps.accountLock.keyFor('user', id, ''));
  return { id, email: email.data };
}

/** `--company x --email y` (or `--company=x --email=y`). */
export function parseArgs(argv: string[]): { company?: string; email?: string } {
  const out: { company?: string; email?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(company|email)(?:=(.*))?$/.exec(argv[i]!);
    if (m) out[m[1] as 'company' | 'email'] = m[2] ?? argv[i + 1];
  }
  return out;
}

async function main(): Promise<void> {
  const { company, email } = parseArgs(process.argv.slice(2));
  if (!company || !email) throw new Error('usage: tenant:reset-mfa --company <company uuid> --email <email>');
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const reset = await resetTenantMfa(company, email, {
      prisma,
      audit: new AuditService(prisma),
      accountLock: new AccountLockService(new PgThrottlerStorage(prisma)),
    });
    console.log(`tenant user two-step sign-in reset: ${reset.email} (${reset.id}). They sign in with their password alone and can turn it on again in Settings.`);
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
