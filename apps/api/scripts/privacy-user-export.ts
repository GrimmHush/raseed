import { Logger, type LoggerService } from '@nestjs/common';
import { emailField, type PlatformAuditAction } from '@raseed/shared';
import { z } from 'zod';
import { safeTrace } from '../src/common/errors/safe-error';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import type { TenantDb } from '../src/tenancy/tenant.extension';

/**
 * M16 Task 4 (audit-15 L24; owner ruling O4; ruling M16-c): one person's data, on request, as JSON on stdout.
 * Runbook: docs/runbooks/privacy-requests.md. Requests reach Raseed through the tenant's MANAGEMENT (O4).
 *
 *   node dist/scripts/privacy-user-export.js <email|userId> > export.json      (pnpm --filter @raseed/api privacy:user-export ...)
 *
 * M16-c: the CLI runs in the api container (`railway ssh`), whose disk is lost at the next deploy, so it writes no file:
 * the JSON goes to stdout and everything else (Nest's boot lines included) to stderr.
 *
 * Which company: `users.email` and `users.id` are unique across companies, but no role that runs here can read `users`
 * across them (FORCE RLS; the platform role has no grant on it, and the pre-authentication client is banned outside
 * auth). So the CLI pages every company id through PlatformDirectoryService.listCompanyIdsAfter (cross-tenant call 23,
 * ids only) and asks each company, inside `runInTenant(systemTenantContext(companyId))` as the app role under RLS,
 * whether it holds the user. The export itself is one more such transaction for the user's company: every read is the
 * app role's ordinary SELECT (no owner role, no cross-tenant read of a tenant table).
 *
 * The contents are an allowlist (audit-15 L24), one explicit `select` per table, never a spread row:
 *   - `users`: name, email, phone, role, locale, homeProjectId, active, createdAt, lastLoginAt, lastLoginDevice,
 *     lastLoginIp, emailVerifiedAt, mfaEnabled, termsVersion, termsAcceptedAt, privacyVersion, termsAcceptedCapacity
 *     (plus id and companyId; the terms columns are the user's own acceptance record, M16-g, and the capacity they
 *     typed when accepting for the company, M17-l). Never passwordHash, sessionVersion or activeDeviceId;
 *   - `user_mfa`: the enabled-at time only, never the secret, the pending secret or the recovery-code hashes;
 *   - reset and verification links: created, expires and used times only, never `tokenHash`;
 *   - `audit_logs` where the user acted or the row is about the user (entity 'User', entityId = the user), with ip and
 *     deviceId, except on a row another user made (a manager's change to this user: the ip and device are the manager's).
 *     `before` and `after` are included only on the rows ABOUT the user: on a row where the user acted on something
 *     else they describe that thing, which can be another person (USER_CREATED carries the new user's name). One
 *     exception (M18, D-168): on a SUBSCRIPTION_CANCELLED row the user made, `cancellation: { reason, note }`, those two
 *     keys picked from `after` by name, never the rest of it: the note is free text the user wrote, kept for good in
 *     the append-only trail (owner answer Q1 = A), so it is the one copy that can never be erased and must be exported;
 *   - M17c: `terms_acceptances` (version, method, time and the IP kept as the legal proof, C5), `terms_banner_states`
 *     (first and last impression, count, dismissal) and `terms_email_sends` (version, locale, send and delivery
 *     status; never the provider message id) of the user;
 *   - `sync_commands` of the user (device id, type, time);
 *   - the ids and dates of what they created or decided: movements, transfers, edit requests, imports, asset
 *     assignments, payments recorded, stock counts started, posted or cancelled, and the stock count lines they counted;
 *   - a platform admin with that email or id: the `platform_admins` row without hash, secret or session version, and
 *     the platform audit rows they made (PlatformDirectoryService.findAdmin, listAdmins, listPlatformAudit).
 *
 * M19 (T5, audit-24 row 30, ruling M19-f, D-181): every export is recorded in the platform trail as PERSONAL_DATA_EXPORTED
 * (null admin id; `details: { via: 'cli', companyId, targetUserId, targetAdminId }`, ids only, null where the person is
 * not a tenant user or not a platform admin), through `recordPlatformAuditStrict`, BEFORE the JSON reaches stdout
 * (`writeUserExport`). A failed write means nothing on stdout and exit 1: an export with no record is never served.
 * A refusal (no such person) writes no row.
 */

/** The platform audit code this script writes. A constant, so the web's tenant audit-label scanner does not read it. */
const DATA_EXPORTED: PlatformAuditAction = 'PERSONAL_DATA_EXPORTED';

/** What the operator reads when the audit write fails before an export (M19-f): the file they redirected to is empty. */
export const NOT_EXPORTED = 'nothing was exported: the audit row could not be written';

/** M18 (D-168): `reason` and `note` from a SUBSCRIPTION_CANCELLED row's `after`, each a string or null; nothing else. */
function cancellationOf(after: unknown): { reason: string | null; note: string | null } {
  const body = after !== null && typeof after === 'object' && !Array.isArray(after) ? (after as Record<string, unknown>) : {};
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  return { reason: text(body.reason), note: text(body.note) };
}

export const USAGE = [
  'usage: privacy:user-export <email|userId>   one person\'s data as JSON on stdout; redirect it to a file you send them',
  '  Run only for a request that came through the company\'s managers or passed the identity check (docs/runbooks/privacy-requests.md).',
].join('\n');

/** The person to find: by user id (a uuid) or by email, normalised as signup stores it. */
export type UserRef = { id: string } | { email: string };

export function parseUserRef(raw: string): UserRef {
  const text = raw.trim();
  if (z.string().uuid().safeParse(text).success) return { id: text.toLowerCase() };
  const email = emailField.safeParse(text);
  if (email.success) return { email: email.data };
  throw new Error('invalid input: give a user id (uuid) or an email address');
}

/**
 * Every Nest log line to stderr: PrismaService.onModuleInit logs its boot line through Nest's ConsoleLogger, which
 * writes everything but errors to stdout, and stdout here is the export.
 */
export function logToStderr(): void {
  const write = (level: string) => (message: unknown, context?: unknown) => {
    process.stderr.write(`[${level}]${typeof context === 'string' ? ` [${context}]` : ''} ${String(message)}\n`);
  };
  const logger: LoggerService = { log: write('log'), error: write('error'), warn: write('warn'), debug: write('debug'), verbose: write('verbose') };
  Logger.overrideLogger(logger);
}

/**
 * The company that holds the user, or null: pages every company id (cross-tenant call 23, ids only) and looks for the
 * user inside each company's own tenant transaction, as the app role under RLS.
 */
export async function findUserCompany(prisma: PrismaService, directory: PlatformDirectoryService, ref: UserRef): Promise<{ companyId: string; userId: string } | null> {
  let cursor: string | null = null;
  for (;;) {
    const ids = await directory.listCompanyIdsAfter(cursor, 500);
    for (const companyId of ids) {
      const user = await prisma.runInTenant(systemTenantContext(companyId), (db) => db.user.findFirst({ where: ref, select: { id: true } }));
      if (user) return { companyId, userId: user.id };
    }
    if (ids.length < 500) return null;
    cursor = ids[ids.length - 1]!;
  }
}

/** What a user did, by the columns that name them: `as` lists the roles they had on that row. */
function roles<T extends Record<string, unknown>>(row: T, userId: string, columns: Record<string, keyof T>): string[] {
  return Object.entries(columns)
    .filter(([, column]) => row[column] === userId)
    .map(([name]) => name);
}

/** The user's rows in their company, allowlisted (see the file comment). Inside the caller's tenant transaction. */
async function tenantUserData(db: TenantDb, userId: string) {
  const user = await db.user.findFirstOrThrow({
    where: { id: userId },
    select: {
      id: true,
      companyId: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      locale: true,
      homeProjectId: true,
      active: true,
      createdAt: true,
      lastLoginAt: true,
      lastLoginDevice: true,
      lastLoginIp: true,
      emailVerifiedAt: true,
      mfaEnabled: true,
      termsVersion: true,
      termsAcceptedAt: true,
      privacyVersion: true,
      termsAcceptedCapacity: true,
    },
  });
  const company = await db.company.findFirstOrThrow({ select: { id: true, name: true } });
  const mfa = await db.userMfa.findFirst({ where: { userId }, select: { totpEnabledAt: true } });
  const linkTimes = { createdAt: true, expiresAt: true, usedAt: true } as const;
  const passwordResetLinks = await db.passwordResetToken.findMany({ where: { userId }, select: linkTimes, orderBy: { createdAt: 'asc' } });
  const emailVerificationLinks = await db.emailVerificationToken.findMany({ where: { userId }, select: linkTimes, orderBy: { createdAt: 'asc' } });

  const audit = await db.auditLog.findMany({
    where: { OR: [{ actorId: userId }, { entity: 'User', entityId: userId }] },
    select: { id: true, at: true, action: true, entity: true, entityId: true, actorId: true, ip: true, deviceId: true, before: true, after: true },
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
  });
  const auditLogs = audit.map(({ before, after, ip, deviceId, ...row }) => {
    const aboutUser = row.entity === 'User' && row.entityId === userId;
    // Another user's action on this user (a manager's USER_UPDATED): the ip and device are that user's, not this one's.
    // A row with no actor (a failed sign-in on this account, a system action) keeps them.
    const byOther = row.actorId !== null && row.actorId !== userId;
    // M18 (D-168): the user's own cancellation reason and note, by name; never the rest of `after`.
    const cancellation = row.actorId === userId && row.action === 'SUBSCRIPTION_CANCELLED' ? cancellationOf(after) : null;
    return {
      ...row,
      actedByUser: row.actorId === userId,
      ...(byOther ? {} : { ip, deviceId }),
      ...(aboutUser ? { before, after } : {}),
      ...(cancellation ? { cancellation } : {}),
    };
  });

  const syncCommands = await db.syncCommand.findMany({
    where: { userId },
    select: { id: true, deviceId: true, type: true, appliedAt: true },
    orderBy: [{ appliedAt: 'asc' }, { id: 'asc' }],
  });
  const termsAcceptances = await db.termsAcceptance.findMany({
    where: { userId },
    select: { version: true, method: true, acceptedAt: true, ip: true },
    orderBy: [{ acceptedAt: 'asc' }, { version: 'asc' }],
  });
  const termsBannerStates = await db.termsBannerState.findMany({
    where: { userId },
    select: { version: true, firstSeenAt: true, lastSeenAt: true, seenCount: true, dismissedAt: true },
    orderBy: { version: 'asc' },
  });
  const termsEmailSends = await db.termsEmailSend.findMany({
    where: { userId },
    select: { version: true, locale: true, sendStatus: true, deliveryStatus: true, deliveryAt: true, createdAt: true },
    orderBy: { version: 'asc' },
  });
  const movements = await db.movement.findMany({
    where: { createdById: userId },
    select: { id: true, type: true, occurredAt: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const transfers = (
    await db.transfer.findMany({
      where: { OR: [{ dispatchedById: userId }, { receivedById: userId }, { cancelledById: userId }] },
      select: { id: true, createdAt: true, receivedAt: true, cancelledAt: true, dispatchedById: true, receivedById: true, cancelledById: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
  ).map((t) => ({
    id: t.id,
    as: roles(t, userId, { dispatched: 'dispatchedById', received: 'receivedById', cancelled: 'cancelledById' }),
    createdAt: t.createdAt,
    receivedAt: t.receivedAt,
    cancelledAt: t.cancelledAt,
  }));
  const editRequests = (
    await db.editRequest.findMany({
      where: { OR: [{ requestedById: userId }, { decidedById: userId }] },
      select: { id: true, createdAt: true, decidedAt: true, requestedById: true, decidedById: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
  ).map((e) => ({ id: e.id, as: roles(e, userId, { requested: 'requestedById', decided: 'decidedById' }), createdAt: e.createdAt, decidedAt: e.decidedAt }));
  const imports = (
    await db.importJob.findMany({
      where: { OR: [{ createdById: userId }, { committedById: userId }, { reversedById: userId }] },
      select: { id: true, createdAt: true, committedAt: true, reversedAt: true, createdById: true, committedById: true, reversedById: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
  ).map((i) => ({
    id: i.id,
    as: roles(i, userId, { created: 'createdById', committed: 'committedById', reversed: 'reversedById' }),
    createdAt: i.createdAt,
    committedAt: i.committedAt,
    reversedAt: i.reversedAt,
  }));
  const assetAssignments = (
    await db.assetAssignment.findMany({
      where: { OR: [{ issuedById: userId }, { returnedById: userId }] },
      select: { id: true, issuedAt: true, returnedAt: true, issuedById: true, returnedById: true },
      orderBy: [{ issuedAt: 'asc' }, { id: 'asc' }],
    })
  ).map((a) => ({ id: a.id, as: roles(a, userId, { issued: 'issuedById', returned: 'returnedById' }), issuedAt: a.issuedAt, returnedAt: a.returnedAt }));
  const stockCounts = (
    await db.stockCount.findMany({
      where: { OR: [{ startedById: userId }, { postedById: userId }, { cancelledById: userId }] },
      select: { id: true, createdAt: true, postedAt: true, cancelledAt: true, startedById: true, postedById: true, cancelledById: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
  ).map((c) => ({
    id: c.id,
    as: roles(c, userId, { started: 'startedById', posted: 'postedById', cancelled: 'cancelledById' }),
    createdAt: c.createdAt,
    postedAt: c.postedAt,
    cancelledAt: c.cancelledAt,
  }));
  const stockCountLines = await db.stockCountLine.findMany({
    where: { countedById: userId },
    select: { id: true, countedAt: true },
    orderBy: [{ countedAt: 'asc' }, { id: 'asc' }],
  });
  const paymentsRecorded = await db.payment.findMany({ where: { recordedById: userId }, select: { id: true, paidAt: true }, orderBy: [{ paidAt: 'asc' }, { id: 'asc' }] });

  return {
    user,
    company,
    mfa: { enabledAt: mfa?.totpEnabledAt ?? null },
    passwordResetLinks,
    emailVerificationLinks,
    auditLogs,
    syncCommands,
    termsAcceptances,
    termsBannerStates,
    termsEmailSends,
    records: { movements, transfers, editRequests, imports, assetAssignments, paymentsRecorded, stockCounts, stockCountLines },
  };
}

/** A platform admin with that email or id, without hash, secret or session version, and the platform audit rows they made. */
async function platformAdminData(directory: PlatformDirectoryService, ref: UserRef) {
  const admin = await directory.findAdmin(ref);
  if (!admin) return null;
  const summary = (await directory.listAdmins()).find((a) => a.id === admin.id);
  const audit: { id: string; at: Date; action: string; companyId: string | null; ip: string | null; details: unknown }[] = [];
  let cursor: string | undefined;
  do {
    const page = await directory.listPlatformAudit({ limit: 100, ...(cursor ? { cursor } : {}) });
    for (const row of page.items) {
      if (row.admin?.id === admin.id) audit.push({ id: row.id, at: row.at, action: row.action, companyId: row.companyId, ip: row.ip, details: row.details });
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return {
    admin: { id: admin.id, email: admin.email, name: admin.name, active: admin.active, createdAt: summary?.createdAt ?? null, mfaEnabledAt: admin.totpEnabledAt },
    platformAuditLogs: audit.reverse(),
  };
}

/** Whose data an export holds: ids only, null where the person is not a tenant user or not a platform admin. */
export interface ExportTarget {
  companyId: string | null;
  userId: string | null;
  adminId: string | null;
}

/** The export: a tenant user, a platform admin, or both (one email may be both). Throws when neither exists. */
export async function exportUser(prisma: PrismaService, directory: PlatformDirectoryService, ref: UserRef, now: Date): Promise<{ data: object; target: ExportTarget }> {
  const found = await findUserCompany(prisma, directory, ref);
  const tenantUser = found
    ? await prisma.runInTenant(systemTenantContext(found.companyId), (db) => tenantUserData(db, found.userId), { timeoutMs: 120_000 })
    : null;
  const platformAdmin = await platformAdminData(directory, ref);
  if (!tenantUser && !platformAdmin) throw new Error(`refusing: no user or platform admin with ${'email' in ref ? 'email' : 'id'} ${'email' in ref ? ref.email : ref.id}`);
  return {
    data: { format: 'raseed-user-export/1', exportedAt: now.toISOString(), tenantUser, platformAdmin },
    target: { companyId: found?.companyId ?? null, userId: found?.userId ?? null, adminId: platformAdmin?.admin.id ?? null },
  };
}

/**
 * M19-f: the PERSONAL_DATA_EXPORTED row first (strict: a failure rejects), then the JSON to `out`, once. Nothing reaches
 * `out` unless the row was written.
 */
export async function writeUserExport(
  data: object,
  target: ExportTarget,
  deps: { directory: Pick<PlatformDirectoryService, 'recordPlatformAuditStrict'>; out: (s: string) => void },
): Promise<void> {
  try {
    await deps.directory.recordPlatformAuditStrict({
      platformAdminId: null,
      action: DATA_EXPORTED,
      ...(target.companyId ? { companyId: target.companyId } : {}),
      details: { via: 'cli', companyId: target.companyId, targetUserId: target.userId, targetAdminId: target.adminId },
    });
  } catch (error) {
    // A plain Error, so `main` prints this line for the operator (with the trace below it); stdout stays empty.
    throw new Error(`${NOT_EXPORTED}\n${safeTrace(error)}`);
  }
  deps.out(`${JSON.stringify(data, null, 2)}\n`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
    console.log(USAGE);
    return;
  }
  if (argv.length !== 1) throw new Error(USAGE);
  const ref = parseUserRef(argv[0]!);
  logToStderr();
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard; its log line goes to stderr
    const directory = new PlatformDirectoryService(prisma);
    const { data, target } = await exportUser(prisma, directory, ref, new Date());
    await writeUserExport(data, target, { directory, out: (s) => process.stdout.write(s) });
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // As tenant-delete.ts: a refusal or usage line is a plain Error written for the operator; anything else goes
    // through safeTrace (class, code, frames; never a message that may quote a URL or a row).
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
