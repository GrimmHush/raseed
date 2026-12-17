import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { emailField, phoneField, Role } from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../src/audit/audit.service';
import { AccountLockService } from '../src/auth/account-lock.service';
import { AuthService, EmailChangeMailError, emailChangeErrorClass, type EmailChangeSend } from '../src/auth/auth.service';
import { isDisposableEmail } from '../src/auth/disposable-email';
import { PasswordService } from '../src/auth/password.service';
import { PgThrottlerStorage } from '../src/auth/pg-throttler.storage';
import { Clock } from '../src/common/clock';
import { EmailRegistry } from '../src/email/email.registry';
import { PrismaService } from '../src/prisma/prisma.service';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { isDeIdentified } from '../src/users/de-identified';

/**
 * M17 (Ruling M17-g, audit 2): the operator's way to correct the sign-in email (or phone) of a tenant user whom no
 * colleague can correct: the company's only active MANAGEMENT user (a manager cannot change their OWN contact in the app,
 * 403 SELF_CHANGE). Run with production database access (docs/runbooks/privacy-requests.md "Correction"):
 *
 *   pnpm --filter @raseed/api tenant:correct-email --company <uuid> --user <uuid> --email new@example.com            dry run
 *   pnpm --filter @raseed/api tenant:correct-email --company <uuid> --user <uuid> (--email <new> | --phone <+E.164>) --execute
 *
 * The operator confirms the person's identity and company out of band first (the runbook): this tool trusts its
 * arguments. Dry run is the default: it runs every check and the update itself, then rolls the transaction back, so a
 * collision with another company's user (invisible under RLS, but caught by the unique index) is found without a change.
 *
 * As reset-tenant-mfa.ts: an ordinary SYSTEM tenant context (systemTenantContext) as the app role under RLS, and ONE
 * transaction under the company lock (the row FOR NO KEY UPDATE, the lock UsersService.update takes, so a manager
 * promoted at the same moment cannot also pass the "no other manager" check). Refused, with nothing written, when:
 * the user is unknown in that company, inactive, or de-identified (users/de-identified.ts); the company has ANOTHER
 * active MANAGEMENT user (a colleague corrects it in Users, with the notice to the old address and the audit trail of an
 * in-app change); the new email is a disposable domain, or the same as now; or the contact is held by any user of any
 * company (EMAIL_TAKEN / PHONE_TAKEN in the app).
 *
 * `--execute`, for an email: `email` set, `emailVerifiedAt` NULL, `sessionVersion` + 1 (the old address's sessions end,
 * as in UsersService.apply), the user's open reset links spent and a fresh verification link bound to the new address
 * (AuthService.prepareEmailChangeMail, the in-app change's own mail builder), `USER_UPDATED { contactChanged:
 * ['email'], via: 'cli' }` with a null actor (no company user acted). Only after the commit are the verification link
 * (to the new address) and the notice (to the old one, never naming the new) given to the provider (not awaited; a fault
 * building one is logged by class, the change stands, exit 0, and the printout says which went out: M18, carry D2). A phone change
 * sets `phone` and audits `contactChanged: ['phone']`: no email, no session change (as in the app).
 * `companies.signupEmailKey` is never touched (D-095): a later export goes to the signup owner's current address once it
 * is verified again.
 */

export interface CorrectEmailDeps {
  prisma: PrismaService;
  audit: AuditService;
  /** Only `prepareEmailChangeMail` is used. */
  auth: Pick<AuthService, 'prepareEmailChangeMail'>;
}

export interface CorrectEmailArgs {
  company: string;
  user: string;
  email?: string;
  phone?: string;
  execute: boolean;
}

export interface CorrectEmailResult {
  userId: string;
  companyId: string;
  field: 'email' | 'phone';
  executed: boolean;
  /** True when every send was built and given to the provider (delivery is not awaited); `mailSends.sent` names them. */
  mailed: boolean;
  /** True when building or handing over the mails threw after the commit: the change is saved, a mail is not sent. */
  mailFailed: boolean;
  /**
   * M18 (carry D2, T11 review M2): the sends given to the provider and those that were not (EmailChangeMailError on a
   * fault). Null when nothing was sent, or when the fault did not say which, so no send is known to have gone out. With
   * no old address there is no notice, so `sent` is the verification link alone.
   */
  mailSends: { notSent: readonly EmailChangeSend[]; sent: readonly EmailChangeSend[] } | null;
}

/** Thrown inside the transaction on a dry run, so everything the checks and the update did is rolled back. */
class DryRunRollback extends Error {}

export async function correctTenantContact(args: CorrectEmailArgs, deps: CorrectEmailDeps): Promise<CorrectEmailResult> {
  const companyId = z.string().uuid().safeParse(args.company);
  if (!companyId.success) throw new Error('invalid input: company must be a uuid');
  const userId = z.string().uuid().safeParse(args.user);
  if (!userId.success) throw new Error('invalid input: user must be a uuid');
  if ((args.email === undefined) === (args.phone === undefined)) throw new Error('invalid input: give exactly one of --email and --phone');
  let email: string | undefined;
  let phone: string | undefined;
  if (args.email !== undefined) {
    const parsed = emailField.safeParse(args.email);
    if (!parsed.success) throw new Error('invalid input: email');
    email = parsed.data;
    if (isDisposableEmail(email)) throw new Error('refusing: the new email is a disposable domain');
  } else {
    const parsed = phoneField.safeParse(args.phone);
    if (!parsed.success) throw new Error('invalid input: phone must be E.164, e.g. +254712345678');
    phone = parsed.data;
  }
  const field = email !== undefined ? 'email' : 'phone';
  const company = companyId.data;

  // A holder, not a `let`: TypeScript does not see the transaction callback assign to a local.
  const out: { mail: Awaited<ReturnType<AuthService['prepareEmailChangeMail']>> } = { mail: null };
  try {
    await deps.prisma.runInTenant(systemTenantContext(company), async (db) => {
      // The company lock first (see the file comment). The company is named in every query as well as set by RLS.
      const locked = await db.$queryRaw<{ id: string }[]>`SELECT id FROM companies WHERE id = ${company}::uuid FOR NO KEY UPDATE`;
      if (locked.length !== 1) throw new Error(`refusing: no company ${company}`);
      const user = await db.user.findFirst({
        where: { companyId: company, id: userId.data },
        select: { id: true, active: true, email: true, phone: true, locale: true },
      });
      if (!user) throw new Error(`refusing: no user ${userId.data} in company ${company}`);
      if (await isDeIdentified(db, company, user.id)) throw new Error(`refusing: user ${user.id} is de-identified`);
      if (!user.active) throw new Error(`refusing: user ${user.id} is inactive`);
      const others = await db.user.count({ where: { companyId: company, role: Role.MANAGEMENT, active: true, id: { not: user.id } } });
      if (others > 0) {
        throw new Error('refusing: the company has another active MANAGEMENT user; they correct this in Users (docs/runbooks/privacy-requests.md)');
      }
      if (email !== undefined ? email === user.email : phone === user.phone) throw new Error(`refusing: that ${field} is already the user's`);

      try {
        await db.user.update({
          where: { id: user.id },
          data: email !== undefined ? { email, emailVerifiedAt: null, sessionVersion: { increment: 1 } } : { phone },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new Error(`refusing: that ${field} is held by a user of some company`);
        }
        throw error;
      }
      if (email !== undefined) {
        // The links went to the old mailbox (as UsersService.apply does).
        await db.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
        if (args.execute) {
          out.mail = await deps.auth.prepareEmailChangeMail(db, { id: user.id, companyId: company, locale: user.locale, active: true, email, oldEmail: user.email });
        }
      }
      await deps.audit.record({
        action: 'USER_UPDATED',
        entity: 'User',
        entityId: user.id,
        actorId: null,
        after: { contactChanged: [field], via: 'cli' },
      });
      if (!args.execute) throw new DryRunRollback();
    });
  } catch (error) {
    if (error instanceof DryRunRollback) return { userId: userId.data, companyId: company, field, executed: false, mailed: false, mailFailed: false, mailSends: null };
    throw error;
  }
  // Committed: only now do the mails go out. A fault here is the app's own (logged by class); the change stands.
  let mailed = false;
  let mailFailed = false;
  let mailSends: CorrectEmailResult['mailSends'] = null;
  if (out.mail) {
    try {
      mailSends = { notSent: [], sent: out.mail({}) };
      mailed = true;
    } catch (error) {
      // As UsersService.update: by error class only (a message may quote an address); the saved change stands.
      mailFailed = true;
      if (error instanceof EmailChangeMailError) mailSends = { notSent: error.failed, sent: error.sent };
      new Logger('tenant-correct-email').error(`the email-change emails for user ${userId.data} were not sent`, emailChangeErrorClass(error));
    }
  }
  return { userId: userId.data, companyId: company, field, executed: true, mailed, mailFailed, mailSends };
}

/** `--company x --user y --email z | --phone z [--execute]` (or the `--flag=value` form). */
export function parseArgs(argv: string[]): Partial<Omit<CorrectEmailArgs, 'execute'>> & { execute: boolean } {
  const out: Partial<Omit<CorrectEmailArgs, 'execute'>> & { execute: boolean } = { execute: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--execute') {
      out.execute = true;
      continue;
    }
    const m = /^--(company|user|email|phone)(?:=(.*))?$/.exec(argv[i]!);
    if (m) out[m[1] as 'company' | 'user' | 'email' | 'phone'] = m[2] ?? argv[++i];
  }
  return out;
}

/** How the printout names each send. */
const SEND_NAMES: Record<EmailChangeSend, string> = { notice: 'the notice to the old address', verification: 'the verification link to the new address' };

/** What the CLI prints for a result (exported for the e2e: the mail faults are arranged in-process). */
export function formatResult(done: CorrectEmailResult): string {
  if (!done.executed) {
    return `DRY RUN: every check passed for user ${done.userId} of company ${done.companyId}; nothing was changed. Add --execute to change the ${done.field}.`;
  }
  const head = `${done.field} corrected for user ${done.userId} of company ${done.companyId}; audit USER_UPDATED (contactChanged: ${done.field}, via: cli).`;
  if (done.field !== 'email') return head;
  const sessions = ' Their sessions ended; they sign in again.';
  const names = (list: readonly EmailChangeSend[]) => list.map((send) => SEND_NAMES[send]).join(' and ');
  const sends = done.mailSends;
  if (done.mailFailed) {
    // M18 (carry D2): say which send went out and which did not. Unknown, or none went: none is claimed.
    if (sends !== null && sends.sent.length > 0) {
      return (
        `${head} The change is saved. Given to the email provider (delivery is not confirmed): ${names(sends.sent)}. ` +
        `NOT sent (a fault building it; see the log): ${names(sends.notSent)}: tell the person yourself.${sessions}`
      );
    }
    return `${head} The change is saved but the emails were NOT sent (a fault building them; see the log): tell the person yourself.${sessions}`;
  }
  if (done.mailed && sends !== null && sends.sent.length > 0) {
    // T11 review M2: only the sends that were made; a manager with no old address gets the link alone.
    const list = names(sends.sent);
    return `${head} ${list.charAt(0).toUpperCase()}${list.slice(1)} ${sends.sent.length > 1 ? 'were' : 'was'} given to the email provider (delivery is not confirmed).${sessions}`;
  }
  return `${head} No email was sent (EMAIL_PROVIDER unset): tell the person yourself.${sessions}`;
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.company || !parsed.user || (!parsed.email && !parsed.phone)) {
    throw new Error('usage: tenant:correct-email --company <uuid> --user <uuid> (--email <new> | --phone <+E.164>) [--execute]');
  }
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    const storage = new PgThrottlerStorage(prisma);
    const audit = new AuditService(prisma);
    // tsx emits no decorator metadata, so AuthService is built by hand. prepareEmailChangeMail reads only the email
    // registry and the clock; the other collaborators are never touched on this path.
    const unused = undefined as never;
    const auth = new AuthService(prisma, new PasswordService(), unused, audit, new Clock(), new EmailRegistry(), new AccountLockService(storage), unused, storage, unused);
    const done = await correctTenantContact({ company: parsed.company, user: parsed.user, email: parsed.email, phone: parsed.phone, execute: parsed.execute }, { prisma, audit, auth });
    console.log(formatResult(done));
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
