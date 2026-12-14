import { emailField, phoneField } from '@raseed/shared';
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
 *   pnpm --filter @raseed/api tenant:reset-mfa --company <company uuid> --phone +254712345678
 *
 * Exactly one of `--email` and `--phone` (E.164, as signup stores it): a phone-only owner is found by phone.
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
 * Resets one tenant user's two-step sign-in by company and email or phone. Throws with a plain message for an invalid
 * company id, email or phone, both or neither given, an unknown user (in that company), or a user without two-step
 * sign-in; a refusal changes nothing.
 */
export async function resetTenantMfa(
  rawCompanyId: string,
  contact: { email?: string; phone?: string },
  deps: ResetTenantMfaDeps,
): Promise<{ id: string; contact: string }> {
  const companyId = z.string().uuid().safeParse(rawCompanyId);
  if (!companyId.success) throw new Error('invalid input: company must be a uuid');
  if ((contact.email === undefined) === (contact.phone === undefined)) throw new Error('invalid input: give exactly one of --email and --phone');
  let where: { email: string } | { phone: string };
  if (contact.email !== undefined) {
    const email = emailField.safeParse(contact.email);
    if (!email.success) throw new Error('invalid input: email');
    where = { email: email.data };
  } else {
    const phone = phoneField.safeParse(contact.phone);
    if (!phone.success) throw new Error('invalid input: phone must be E.164, e.g. +254712345678');
    where = { phone: phone.data };
  }
  const label = 'email' in where ? where.email : where.phone;

  const id = await deps.prisma.runInTenant(systemTenantContext(companyId.data), async (db) => {
    const user = await db.user.findFirst({ where, select: { id: true, mfaEnabled: true } });
    if (!user) throw new Error(`no user with ${'email' in where ? 'email' : 'phone'} ${label} in company ${companyId.data}`);
    if (!user.mfaEnabled) throw new Error(`two-step sign-in is not on for ${label}; nothing to reset`);
    await clearTenantMfa(db, user.id, { endSessions: true });
    await deps.audit.record({ action: 'USER_MFA_RESET', entity: 'User', entityId: user.id, actorId: null, after: { mfaEnabled: false, via: 'cli' } });
    return user.id;
  });
  await deps.accountLock.clear(deps.accountLock.keyFor('user', id, ''));
  return { id, contact: label };
}

/** `--company x` and `--email y` or `--phone z` (or the `--flag=value` form). */
export function parseArgs(argv: string[]): { company?: string; email?: string; phone?: string } {
  const out: { company?: string; email?: string; phone?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(company|email|phone)(?:=(.*))?$/.exec(argv[i]!);
    if (m) out[m[1] as 'company' | 'email' | 'phone'] = m[2] ?? argv[i + 1];
  }
  return out;
}

async function main(): Promise<void> {
  const { company, email, phone } = parseArgs(process.argv.slice(2));
  if (!company || (!email && !phone)) throw new Error('usage: tenant:reset-mfa --company <company uuid> (--email <email> | --phone <+E.164>)');
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const reset = await resetTenantMfa(company, { email, phone }, {
      prisma,
      audit: new AuditService(prisma),
      accountLock: new AccountLockService(new PgThrottlerStorage(prisma)),
    });
    console.log(`tenant user two-step sign-in reset: ${reset.contact} (${reset.id}). They sign in with their password alone and can turn it on again in Settings.`);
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
