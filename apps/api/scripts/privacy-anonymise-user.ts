import { randomBytes } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { emailIdentityKey, resolveSubscription, Role, type SubscriptionStatusValue } from '@raseed/shared';
import { z } from 'zod';
import { PasswordService } from '../src/auth/password.service';
import { safeTrace } from '../src/common/errors/safe-error';
import { getEnv } from '../src/config/env';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';
import type { AuditActionCode } from '../src/reports/report-labels';
import { isDeIdentified } from '../src/users/de-identified';
import { findUserCompany, logToStderr } from './privacy-user-export';
import { inCompany, ownerClient, type Tx } from './tenant-delete';

/**
 * M16 Task 4 (audit-15 L25; owner ruling O4): erasure of one tenant user is anonymisation. The user row stays (movements,
 * transfers, edit requests, imports, asset assignments, payments and sync commands reference it with NO ACTION, and the
 * audit trail keeps its ids); what identifies the person goes. Runbook: docs/runbooks/privacy-requests.md.
 *
 *   node dist/scripts/privacy-anonymise-user.js <userId>                       dry run: the checks and what would change
 *   node dist/scripts/privacy-anonymise-user.js <userId> --execute [--company-deleted-next]
 *
 * `--execute`, in ONE transaction:
 *   - `name` becomes `Former user #<n>`, n = 1 + the company's earlier USER_ANONYMISED audit rows, counted under the
 *     company lock (a count, so the sequence is per company and never reuses a number while the audit trail, which
 *     nothing may delete, holds the earlier rows);
 *   - `email`, `phone`, `lastLoginAt`, `lastLoginDeviceId`, `lastLoginDevice`, `lastLoginIp`, `activeDeviceId` and
 *     `emailVerifiedAt` (a fact about the address, which is gone) become NULL; `active=false`; `mfaEnabled=false` (it
 *     mirrors the user_mfa row, deleted in the same transaction); `passwordHash` becomes the argon2id hash of 32 random
 *     bytes nobody holds; `sessionVersion` + 1, so every access and refresh token of the user dies. `termsVersion`,
 *     `termsAcceptedAt` and `privacyVersion` (M16-g), and `termsAcceptedCapacity` (M17-l, a job title) are kept: they
 *     identify nobody and are the proof of acceptance;
 *   - M17c (C5): the IP address on the user's `terms_acceptances` rows becomes NULL. The rows stay (version, method, time:
 *     the proof of acceptance) but an IP is personal data, so it goes with the person. `terms_banner_states` and
 *     `terms_email_sends` hold the user id only and stay;
 *   - the user's `user_mfa` row, `password_reset_tokens` and `email_verification_tokens` (which hold the address) are
 *     deleted;
 *   - M17 (owner ruling O4, audit build 7, D-147): the free text the person WROTE, found by each column's own author
 *     column (one row can hold two people's text: a transfer's note is the dispatcher's, its cancel reason the
 *     canceller's), is cleared: nullable text becomes NULL, text a NOT NULL or CHECK rule needs (`movements.reason`,
 *     `movements_reason_required`; `edit_requests.reason`) becomes `[removed: de-identified]`, and so do the string
 *     values of `edit_requests.proposed` keys `reason`, `notes` and `returnNote` and of the text-kind custom fields
 *     (`field_definitions` MOVEMENT/TEXT, deactivated ones included) in `movements.customFields` and in a proposed body's
 *     `customFields`. Number, date and select values stay. A movement an approved request wrote is the requester's
 *     text, not the approver's (movementWrittenBy). See AUTHORED_TEXT. Not changed, only counted: the import jobs
 *     they uploaded or committed (`import_jobs.rows` is the company's spreadsheet; the customer may ask for them to be cleared), the
 *     movements imports wrote of jobs they uploaded or committed (the same spreadsheet), and
 *     `movements.supervisor` / `asset_assignments.personName` equal to the former name, case-insensitive (others' text,
 *     which names third parties more often than the user), and (M18, Q1 = A, D-168) the cancellation notes they wrote
 *     (`audit_logs` SUBSCRIPTION_CANCELLED rows with `after.note`; the trail is append-only). No column here feeds
 *     `unitCost` or `totalValue`, and the `movements_value_rules` trigger fires only on the value columns, so the ledger's numbers do not move;
 *   - a USER_ANONYMISED tenant audit row: no actor, `after: { name: <placeholder>, via: 'cli', cleared, importJobs,
 *     importMovements, nameMatches }` (counts only, never text; as USER_MFA_RESET from reset-tenant-mfa.ts), no old value. The database
 *     role that ran it is printed, not stored: managers read this row.
 *   No CHECK constraint on `users` needs an email or a phone (the only constraints are the primary key and two foreign
 *   keys: 20261107054027_m0_core_tenancy, 20261108130000_m1_tenant_composite_fks), so NULL is used, not a placeholder
 *   address.
 *
 * Refusals (nothing is written): an unknown user; one already anonymised (a USER_ANONYMISED row names them); the last
 * active MANAGEMENT of a company in use (resolveSubscription gives TRIALING, ACTIVE or GRACE: nobody could manage users
 * or billing again), and of a READ_ONLY one unless `--company-deleted-next` (a lapsed company needs a manager to pay its
 * way back); the signup owner (`isSignupOwner`: the address matches `companies.signupEmailKey`, or the company's
 * earliest-created user), whose signup address stays in that key (D-095, never updated), unless `--company-deleted-next`:
 * the key goes only with the company (tenant:delete), so the operator states that is next.
 *
 * Role: the schema owner (`MIGRATION_DATABASE_URL`) with `app.current_company_id` set, through tenant-delete.ts's
 * `inCompany` (M16-e): owner is NOBYPASSRLS and every table here is FORCE RLS, so it reaches only that company. The app
 * role cannot do it all: it has no DELETE on `password_reset_tokens` or `email_verification_tokens` (REVOKE ALL, then
 * GRANT SELECT, INSERT and UPDATE ("usedAt") only: 20261210120000_m8_password_reset_tokens,
 * 20261212100000_m11_email_verification). It could do the rest (UPDATE on `users` from the default privileges,
 * DELETE on `user_mfa` from 20261214110000_m14_tenant_mfa, INSERT on `audit_logs` from 20261107054430_m0_rls), but
 * splitting the work across two roles means two transactions and a half-anonymised user when the second fails; one
 * owner transaction is all or nothing. The owner inserts the audit row as the table's owner under the
 * `tenant_isolation_insert` policy (m0_rls), which checks the company setting.
 *
 * Which company: the user id is looked up as privacy-user-export.ts does (company ids through
 * PlatformDirectoryService.listCompanyIdsAfter, then each company's own tenant transaction as the app role).
 *
 * Lock order: the company row FOR NO KEY UPDATE first (the lock UsersService.update and EntitlementsService.lockCompany
 * take, so a manager demoted or deactivated at the same moment cannot also pass the last-MANAGEMENT count), then
 * `user_mfa` before `users` (src/auth/tenant-mfa.ts LOCK ORDER).
 *
 * The audit trail is not rewritten: rows before this one keep their `before`/`after` (names, emails, and the copies of a
 * reason or note: MOVEMENT_CREATED, MOVEMENT_VOIDED, MOVEMENT_CORRECTED, EDIT_REQUEST_CREATED, EDIT_REQUEST_APPROVED and
 * EDIT_REQUEST_REJECTED (the decision note), TRANSFER_CANCELLED, IMPORT_REVERSED (the undo reason)), as audit-15 L25 recommends
 * pending counsel (question 6; D-136: append-only, no UPDATE policy). Copies outside the database age out on their own
 * schedule (the runbook).
 */

/** The tenant audit code this script writes (labelled in settings.json audit.actions and report-labels.ts). */
const USER_ANONYMISED: AuditActionCode = 'USER_ANONYMISED';

export const USAGE = [
  'usage: privacy:anonymise-user <userId>                                    dry run: the checks and what would change',
  '       privacy:anonymise-user <userId> --execute [--company-deleted-next]',
  '  --company-deleted-next  the company itself is deleted next (tenant:delete): needed for the signup owner, and for',
  '                          the last active manager of a READ_ONLY company',
  '  Run only for a request routed through the company\'s managers or that passed the identity check (docs/runbooks/privacy-requests.md).',
].join('\n');

export interface AnonymiseFlags {
  execute: boolean;
  companyDeletedNext: boolean;
}

export function parseArgs(argv: string[]): { kind: 'help' } | { kind: 'run'; userId: string; flags: AnonymiseFlags } {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return { kind: 'help' };
  const [first, ...rest] = argv;
  if (first === undefined || first.startsWith('-')) throw new Error(USAGE);
  const flags: AnonymiseFlags = { execute: false, companyDeletedNext: false };
  for (const arg of rest) {
    if (arg === '--execute' && !flags.execute) flags.execute = true;
    else if (arg === '--company-deleted-next' && !flags.companyDeletedNext) flags.companyDeletedNext = true;
    else throw new Error(USAGE);
  }
  const id = z.string().uuid().safeParse(first.trim());
  if (!id.success) throw new Error('invalid input: the user id must be a uuid');
  return { kind: 'run', userId: id.data.toLowerCase(), flags };
}

export function placeholderName(n: number): string {
  return `Former user #${n}`;
}

/** O4: what replaces text the person wrote where a rule needs some text. Data, not UI copy, so English. */
const DE_IDENTIFIED_TEXT = '[removed: de-identified]';

/** The keys of an edit request's proposed body whose string values are the requester's free text. */
const PROPOSED_TEXT_KEYS = ['reason', 'notes', 'returnNote'];

/** True when the JSON object `obj` holds a string under one of `keys`. CASE first: jsonb_each refuses a non-object. */
const hasText = (obj: Prisma.Sql, keys: Prisma.Sql) =>
  Prisma.sql`(CASE WHEN jsonb_typeof(${obj}) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_each(${obj}) AS e(k, v) WHERE e.k = ANY(${keys}) AND jsonb_typeof(e.v) = 'string') ELSE false END)`;

/** `obj` with the string values under `keys` replaced by the placeholder (only where hasText holds). */
const withText = (obj: Prisma.Sql, keys: Prisma.Sql) =>
  Prisma.sql`(${obj} || COALESCE((SELECT jsonb_object_agg(e.k, to_jsonb(${DE_IDENTIFIED_TEXT}::text)) FROM jsonb_each(${obj}) AS e(k, v) WHERE e.k = ANY(${keys}) AND jsonb_typeof(e.v) = 'string'), '{}'::jsonb))`;

const col = (name: string) => Prisma.raw(`"${name}"`);

/** Who wrote a row's text: a predicate on the row, given the company and the user. */
type WrittenBy = (companyId: string, userId: string) => Prisma.Sql;

/** The row's own author column. */
const byColumn =
  (author: string): WrittenBy =>
  (_companyId, userId) =>
    Prisma.sql`${col(author)} = ${userId}::uuid`;

/**
 * Who wrote a movement's text (controller rulings A and B on Task 10):
 * - a row an approved edit request wrote (`editRequestId` set: the VOID, the CORRECT replacement, the approved ISSUE)
 *   holds the REQUESTER's text, passed through verbatim from the request, though `createdById` is the approver's;
 * - any other row is its `createdById`'s (direct entries and corrections, transfer-cancel and import-undo voids);
 * - a row an import wrote (`importJobId` set) is never cleared: it is the company's spreadsheet, as `import_jobs.rows`
 *   is. Those rows are counted instead (importMovements).
 */
const movementWrittenBy: WrittenBy = (companyId, userId) =>
  Prisma.sql`"importJobId" IS NULL AND (("editRequestId" IS NULL AND "createdById" = ${userId}::uuid) OR "editRequestId" IN (SELECT er."id" FROM "edit_requests" er WHERE er."companyId" = ${companyId}::uuid AND er."requestedById" = ${userId}::uuid))`;

/**
 * The free-text columns, each with who wrote it (audit build 7). `match` picks the rows with text to change and `set`
 * changes it; the count (dry run) and the UPDATE share both, so they agree. `textKeys` is the company's text-kind
 * MOVEMENT custom-field keys, as a `text[]` parameter. `updatedAt` is moved where the table has one.
 */
interface AuthoredText {
  label: string;
  table: string;
  writtenBy: WrittenBy;
  match: (textKeys: Prisma.Sql) => Prisma.Sql;
  set: (textKeys: Prisma.Sql) => Prisma.Sql;
}
const toNull = (table: string, column: string, writtenBy: WrittenBy, touch = false): AuthoredText => ({
  label: `${table}.${column}`,
  table,
  writtenBy,
  match: () => Prisma.sql`${col(column)} IS NOT NULL`,
  set: () => (touch ? Prisma.sql`${col(column)} = NULL, "updatedAt" = now()` : Prisma.sql`${col(column)} = NULL`),
});
const toPlaceholder = (table: string, column: string, writtenBy: WrittenBy, touch = false): AuthoredText => ({
  label: `${table}.${column}`,
  table,
  writtenBy,
  match: () => Prisma.sql`${col(column)} IS NOT NULL`,
  set: () => (touch ? Prisma.sql`${col(column)} = ${DE_IDENTIFIED_TEXT}, "updatedAt" = now()` : Prisma.sql`${col(column)} = ${DE_IDENTIFIED_TEXT}`),
});
const proposedKeys = Prisma.sql`${PROPOSED_TEXT_KEYS}::text[]`;
const proposedFields = Prisma.sql`("proposed" -> 'customFields')`;
const proposedTop = Prisma.sql`(CASE WHEN ${hasText(Prisma.sql`"proposed"`, proposedKeys)} THEN ${withText(Prisma.sql`"proposed"`, proposedKeys)} ELSE "proposed" END)`;

const AUTHORED_TEXT: readonly AuthoredText[] = [
  toPlaceholder('movements', 'reason', movementWrittenBy),
  toNull('movements', 'returnNote', movementWrittenBy),
  {
    label: 'movements.customFields',
    table: 'movements',
    writtenBy: movementWrittenBy,
    match: (keys) => hasText(Prisma.sql`"customFields"`, keys),
    set: (keys) => Prisma.sql`"customFields" = ${withText(Prisma.sql`"customFields"`, keys)}`,
  },
  toNull('transfers', 'note', byColumn('dispatchedById'), true),
  toNull('transfers', 'cancelReason', byColumn('cancelledById'), true),
  toNull('stock_counts', 'note', byColumn('startedById'), true),
  toPlaceholder('edit_requests', 'reason', byColumn('requestedById'), true),
  {
    label: 'edit_requests.proposed',
    table: 'edit_requests',
    writtenBy: byColumn('requestedById'),
    match: (keys) => Prisma.sql`(${hasText(Prisma.sql`"proposed"`, proposedKeys)} OR ${hasText(proposedFields, keys)})`,
    set: (keys) =>
      Prisma.sql`"proposed" = (CASE WHEN ${hasText(proposedFields, keys)} THEN jsonb_set(${proposedTop}, '{customFields}', ${withText(proposedFields, keys)}) ELSE ${proposedTop} END), "updatedAt" = now()`,
  },
  toNull('edit_requests', 'decisionNote', byColumn('decidedById'), true),
  toNull('asset_assignments', 'notes', byColumn('issuedById')),
  toNull('asset_assignments', 'returnNotes', byColumn('returnedById')),
];

/** Others' text that may name the user: counted against the former name (case-insensitive), never changed. */
const NAME_COLUMNS = [
  { label: 'movements.supervisor', table: 'movements', column: 'supervisor' },
  { label: 'asset_assignments.personName', table: 'asset_assignments', column: 'personName' },
] as const;

const authorOf = (spec: AuthoredText, companyId: string, userId: string, keys: Prisma.Sql) =>
  Prisma.sql`"companyId" = ${companyId}::uuid AND ${spec.writtenBy(companyId, userId)} AND ${spec.match(keys)}`;

/** M17c: the user's acceptance rows that still hold an IP (`--execute` clears it; the rows stay). */
async function countTermsAcceptanceIps(tx: Tx, companyId: string, userId: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM terms_acceptances WHERE "companyId" = ${companyId}::uuid AND "userId" = ${userId}::uuid AND "ip" IS NOT NULL`;
  return row!.n;
}

/** Ruling B: movements imports wrote, of the jobs the user uploaded or committed. Counted, never changed. */
async function countImportMovements(tx: Tx, companyId: string, userId: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM "movements" WHERE "companyId" = ${companyId}::uuid AND "importJobId" IN (
      SELECT j."id" FROM "import_jobs" j WHERE j."companyId" = ${companyId}::uuid AND (j."createdById" = ${userId}::uuid OR j."committedById" = ${userId}::uuid))`;
  return row!.n;
}

async function textKeysOf(tx: Tx, companyId: string): Promise<Prisma.Sql> {
  const fields = await tx.fieldDefinition.findMany({ where: { companyId, entity: 'MOVEMENT', type: 'TEXT' }, select: { key: true } });
  return Prisma.sql`${fields.map((f) => f.key)}::text[]`;
}

/** Rows per AUTHORED_TEXT column that hold text the user wrote. Every query names the company as well. */
async function countAuthoredText(tx: Tx, companyId: string, userId: string): Promise<Record<string, number>> {
  const keys = await textKeysOf(tx, companyId);
  const counts: Record<string, number> = {};
  for (const spec of AUTHORED_TEXT) {
    const [row] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM ${col(spec.table)} WHERE ${authorOf(spec, companyId, userId, keys)}`;
    counts[spec.label] = row!.n;
  }
  return counts;
}

/** Clears the text the user wrote (AUTHORED_TEXT); the rows changed per column. */
async function clearAuthoredText(tx: Tx, companyId: string, userId: string): Promise<Record<string, number>> {
  const keys = await textKeysOf(tx, companyId);
  const counts: Record<string, number> = {};
  for (const spec of AUTHORED_TEXT) {
    counts[spec.label] = await tx.$executeRaw`UPDATE ${col(spec.table)} SET ${spec.set(keys)} WHERE ${authorOf(spec, companyId, userId, keys)}`;
  }
  return counts;
}

/** M18 (Q1 = A): the user's SUBSCRIPTION_CANCELLED audit rows that carry a note. Counted only; the trail is append-only. */
async function countCancelNotes(tx: Tx, companyId: string, userId: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM audit_logs
    WHERE "companyId" = ${companyId}::uuid AND "actorId" = ${userId}::uuid AND "action" = 'SUBSCRIPTION_CANCELLED' AND "after"->>'note' IS NOT NULL`;
  return row!.n;
}

async function countNameMatches(tx: Tx, companyId: string, name: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const { label, table, column } of NAME_COLUMNS) {
    const [row] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM ${col(table)} WHERE "companyId" = ${companyId}::uuid AND lower(${col(column)}) = lower(${name})`;
    counts[label] = row!.n;
  }
  return counts;
}

/** The resolved statuses of a company in use: its last active manager is never anonymised. */
const LIVE: readonly SubscriptionStatusValue[] = ['TRIALING', 'ACTIVE', 'GRACE'];

export interface AnonymisePlan {
  companyId: string;
  userId: string;
  placeholder: string;
  /** The company's resolved subscription status, or null when it has no subscription row. */
  companyStatus: SubscriptionStatusValue | null;
  rows: { userMfa: number; passwordResetTokens: number; emailVerificationTokens: number };
  /** M17c (C5): the user's `terms_acceptances` rows holding an IP (after `--execute`: the IPs cleared). The rows stay. */
  termsAcceptanceIps: number;
  /** O4: rows per AUTHORED_TEXT column holding text the user wrote (after `--execute`: the rows changed). */
  authoredText: Record<string, number>;
  /** The import jobs the user uploaded or committed (D1: the same attribution as importMovements): counted, not cleared (the company's spreadsheet). Ids only. */
  importJobIds: string[];
  /** Movements written by imports the user uploaded or committed: counted, not cleared (ruling B). */
  importMovements: number;
  /** Rows of others' text equal to the former name, case-insensitive: counted, never changed. */
  nameMatches: Record<string, number>;
  /**
   * M18 (owner answer Q1 = A, ruling M18-a, D-168): the user's cancellation notes, the SUBSCRIPTION_CANCELLED audit rows
   * they made that carry `after.note`. Counted, never changed: `audit_logs` is append-only (no UPDATE policy), so the
   * note is a kept copy, as every audit row's is (D-136, D-155).
   */
  cancelNotes: number;
}

/**
 * The checks, inside the caller's owner transaction (setting set; the company locked when executing). Returns the plan
 * or throws a plain refusal.
 */
async function check(tx: Tx, companyId: string, userId: string, flags: AnonymiseFlags, now: Date): Promise<AnonymisePlan> {
  // Every query names the company as well as relying on the setting (as tenant-delete.ts does): were the URL ever a
  // role that bypasses RLS, the guards below would still count one company only.
  const user = await tx.user.findFirst({ where: { companyId, id: userId }, select: { id: true, role: true, active: true, email: true, name: true } });
  if (!user) throw new Error(`refusing: no user ${userId} in company ${companyId}`);
  if (await isDeIdentified(tx, companyId, userId)) throw new Error(`refusing: user ${userId} is already anonymised`);
  const company = await tx.company.findFirstOrThrow({ where: { id: companyId }, select: { signupEmailKey: true } });
  const subscription = await tx.subscription.findFirst({
    where: { companyId },
    select: { status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true },
  });
  const companyStatus = subscription ? resolveSubscription(subscription, now).status : null;

  if (company.signupEmailKey !== null && !flags.companyDeletedNext && (await isSignupOwner(tx, companyId, user, company.signupEmailKey))) {
    throw new Error(
      'refusing: this is the signup owner, whose address is also the company\'s signupEmailKey (D-095), which goes only with the company; ' +
        'pass --company-deleted-next only when the company is deleted next (tenant:delete)',
    );
  }
  if (user.role === Role.MANAGEMENT && user.active) {
    const managers = await tx.user.count({ where: { companyId, role: Role.MANAGEMENT, active: true } });
    // No subscription row is treated as in use (fail closed).
    const live = companyStatus === null || LIVE.includes(companyStatus);
    if (managers <= 1 && (live || (companyStatus === 'READ_ONLY' && !flags.companyDeletedNext))) {
      throw new Error(
        `refusing: the last active MANAGEMENT user of a company that is ${companyStatus ?? 'without a subscription'}; ` +
          (live ? 'the company must name another manager first' : 'have another manager named first, or pass --company-deleted-next when the company is deleted next'),
      );
    }
  }
  const earlier = await tx.auditLog.count({ where: { companyId, action: USER_ANONYMISED } });
  return {
    companyId,
    userId,
    placeholder: placeholderName(earlier + 1),
    companyStatus,
    rows: {
      userMfa: await tx.userMfa.count({ where: { companyId, userId } }),
      passwordResetTokens: await tx.passwordResetToken.count({ where: { companyId, userId } }),
      emailVerificationTokens: await tx.emailVerificationToken.count({ where: { companyId, userId } }),
    },
    termsAcceptanceIps: await countTermsAcceptanceIps(tx, companyId, userId),
    authoredText: await countAuthoredText(tx, companyId, userId),
    importJobIds: (await tx.importJob.findMany({ where: { companyId, OR: [{ createdById: userId }, { committedById: userId }] }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } })).map((j) => j.id),
    importMovements: await countImportMovements(tx, companyId, userId),
    nameMatches: await countNameMatches(tx, companyId, user.name),
    cancelNotes: await countCancelNotes(tx, companyId, userId),
  };
}

/**
 * The signup owner: the user whose address matches `signupEmailKey`, OR the company's earliest-created user of any role,
 * inactive included (signup creates exactly one user, in the company's creation transaction). The second test survives an
 * email change (the key is never updated, D-095) and a demotion, where "the earliest MANAGEMENT user" would drift.
 * Called only when the key is non-null: companies without one (created before M11, or by the pilot migration) hold no
 * signup address.
 */
async function isSignupOwner(tx: Tx, companyId: string, user: { id: string; email: string | null }, signupEmailKey: string): Promise<boolean> {
  if (user.email !== null && emailIdentityKey(user.email) === signupEmailKey) return true;
  const first = await tx.user.findFirst({ where: { companyId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true } });
  return first?.id === user.id;
}

/** The dry run: the checks and the plan, in a READ ONLY owner transaction. Throws a refusal as `--execute` would. */
export async function planAnonymise(owner: PrismaClient, companyId: string, userId: string, flags: AnonymiseFlags, now: Date): Promise<AnonymisePlan> {
  return inCompany(owner, companyId, true, (tx) => check(tx, companyId, userId, flags, now));
}

export interface AnonymiseResult extends AnonymisePlan {
  auditId: string;
  /** The database role that ran it (`current_user`): printed, not stored in the tenant's audit row. */
  dbRole: string;
}

/** Anonymises the user in one owner transaction (see the file comment). `passwordHash` is computed by the caller. */
export async function anonymiseUser(
  owner: PrismaClient,
  companyId: string,
  userId: string,
  flags: AnonymiseFlags,
  passwordHash: string,
  now: Date,
): Promise<AnonymiseResult> {
  return inCompany(owner, companyId, false, async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM companies WHERE id = ${companyId}::uuid FOR NO KEY UPDATE`;
    if (locked.length !== 1) throw new Error(`refusing: no company ${companyId}`);
    const plan = await check(tx, companyId, userId, flags, now);
    // user_mfa before users (tenant-mfa.ts LOCK ORDER).
    const mfa = await tx.userMfa.deleteMany({ where: { companyId, userId } });
    const updated = await tx.user.updateMany({
      where: { companyId, id: userId },
      data: {
        name: plan.placeholder,
        email: null,
        phone: null,
        lastLoginAt: null,
        lastLoginDeviceId: null,
        lastLoginDevice: null,
        lastLoginIp: null,
        activeDeviceId: null,
        emailVerifiedAt: null,
        active: false,
        mfaEnabled: false,
        passwordHash,
        sessionVersion: { increment: 1 },
      },
    });
    if (updated.count !== 1) throw new Error(`refusing: the update matched ${updated.count} users, not 1; nothing was changed`);
    // M17c (C5): the acceptance rows stay as proof; the IP on them goes with the person.
    const termsAcceptanceIps = await tx.$executeRaw`
      UPDATE terms_acceptances SET "ip" = NULL WHERE "companyId" = ${companyId}::uuid AND "userId" = ${userId}::uuid AND "ip" IS NOT NULL`;
    const resets = await tx.passwordResetToken.deleteMany({ where: { companyId, userId } });
    const verifications = await tx.emailVerificationToken.deleteMany({ where: { companyId, userId } });
    const authoredText = await clearAuthoredText(tx, companyId, userId);
    const [who] = await tx.$queryRaw<{ role: string }[]>`SELECT current_user AS role`;
    const audit = await tx.auditLog.create({
      data: {
        companyId,
        actorId: null,
        action: USER_ANONYMISED,
        entity: 'User',
        entityId: userId,
        after: { name: plan.placeholder, via: 'cli', cleared: authoredText, importJobs: plan.importJobIds.length, importMovements: plan.importMovements, nameMatches: plan.nameMatches },
      },
      select: { id: true },
    });
    return {
      ...plan,
      rows: { userMfa: mfa.count, passwordResetTokens: resets.count, emailVerificationTokens: verifications.count },
      termsAcceptanceIps,
      authoredText,
      auditId: audit.id,
      dbRole: who!.role,
    };
  });
}

function formatPlan(plan: AnonymisePlan, done: boolean): string {
  return [
    `${done ? 'anonymised' : 'would anonymise'} user ${plan.userId} of company ${plan.companyId} (company ${plan.companyStatus ?? 'without a subscription'})`,
    `  name -> ${plan.placeholder}${done ? '' : ' (the number is fixed when it runs)'}`,
    '  email, phone, last sign-in, active device, email verified -> NULL; inactive; two-step sign-in off; new random password hash; sessions ended',
    `  rows ${done ? 'deleted' : 'to delete'}: user_mfa ${plan.rows.userMfa}, password_reset_tokens ${plan.rows.passwordResetTokens}, email_verification_tokens ${plan.rows.emailVerificationTokens}`,
    `  IP address on their terms acceptances (rows kept as proof) -> NULL (${done ? 'cleared' : 'would clear'}): ${plan.termsAcceptanceIps}`,
    `  text they wrote -> ${DE_IDENTIFIED_TEXT} or NULL (${done ? 'changed' : 'would change'}): ${counts(plan.authoredText)}`,
    `  import jobs they uploaded or committed (kept: the company's spreadsheet): ${plan.importJobIds.length}${plan.importJobIds.length > 0 ? ` (${plan.importJobIds.join(', ')})` : ''}`,
    `  movements written by imports they uploaded or committed (kept: the company's spreadsheet): ${plan.importMovements}`,
    `  their former name in others' text (counted, not changed): ${counts(plan.nameMatches)}`,
    `  cancellation notes they wrote in the audit trail (kept: append-only, not changed): ${plan.cancelNotes}`,
  ].join('\n');
}

const counts = (byColumn: Record<string, number>) => Object.entries(byColumn).map(([column, n]) => `${column} ${n}`).join(', ');

/** Carry D4: printed on the dry run ("will remain") and after `--execute` ("remain"). */
function companyDeletedNextReminder(companyId: string, done: boolean): string {
  return (
    `REMINDER: --company-deleted-next: company ${companyId} and its companies.signupEmailKey (the signup address) ${done ? 'remain' : 'will remain'} until ` +
    `tenant:delete runs for it (docs/runbooks/tenant-deletion.md). Record it in the request log.`
  );
}

async function main(): Promise<void> {
  const command = parseArgs(process.argv.slice(2));
  if (command.kind === 'help') {
    console.log(USAGE);
    return;
  }
  const { userId, flags } = command;
  const env = getEnv();
  logToStderr();
  const prisma = new PrismaService();
  let found: { companyId: string; userId: string } | null;
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard
    found = await findUserCompany(prisma, new PlatformDirectoryService(prisma), { id: userId });
  } finally {
    await prisma.close();
  }
  if (!found) throw new Error(`refusing: no user ${userId}`);
  const owner = ownerClient(env.MIGRATION_DATABASE_URL);
  try {
    if (!flags.execute) {
      console.log(`${formatPlan(await planAnonymise(owner, found.companyId, userId, flags, new Date()), false)}\nDRY RUN: nothing was changed. Add --execute to anonymise.`);
      if (flags.companyDeletedNext) console.log(companyDeletedNextReminder(found.companyId, false));
      return;
    }
    // The hash is computed before the transaction opens: argon2id takes a noticeable time and the company lock is held
    // for the transaction.
    const passwordHash = await new PasswordService().hash(randomBytes(32).toString('base64url'));
    const done = await anonymiseUser(owner, found.companyId, userId, flags, passwordHash, new Date());
    console.log(`${formatPlan(done, true)}\naudit USER_ANONYMISED ${done.auditId} (database role ${done.dbRole})`);
    if (flags.companyDeletedNext) console.log(companyDeletedNextReminder(done.companyId, true));
  } finally {
    await owner.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // As tenant-delete.ts: refusals and usage are plain Errors for the operator; anything else goes through safeTrace.
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
