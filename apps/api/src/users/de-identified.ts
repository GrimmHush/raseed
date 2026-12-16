import type { Prisma } from '@prisma/client';

/**
 * M17 (M17-i, audit 10): a user is de-identified when a `USER_ANONYMISED` audit row names them (entity `User`, entityId
 * the user's id), the row `privacy:anonymise-user` writes. No column (ruling M17-i): the audit row is the record, and
 * `@@index([companyId, entity, entityId])` makes this one indexed lookup. The where clause is the one of the CLI's
 * "already anonymised" refusal (`scripts/privacy-anonymise-user.ts` `check`).
 *
 * Every query names the company as well as relying on RLS (as the CLI does): were the client ever a role that bypasses
 * RLS, the answer would still be about one company. `entityId` is a varchar, so the id must be the row's canonical
 * (lower-case) id, never a path parameter as typed.
 *
 * The client is typed structurally, so the request's tenant client, a CLI owner transaction and a job's client all fit.
 */
export const USER_ANONYMISED_ACTION = 'USER_ANONYMISED';

export interface AuditLogReader {
  auditLog: {
    count(args: { where: Prisma.AuditLogWhereInput }): PromiseLike<number>;
    findMany(args: {
      where: Prisma.AuditLogWhereInput;
      select: { entityId: true };
    }): PromiseLike<{ entityId: string | null }[]>;
  };
}

const anonymisedRows = (companyId: string, entityId: Prisma.StringNullableFilter | string): Prisma.AuditLogWhereInput => ({
  companyId,
  action: USER_ANONYMISED_ACTION,
  entity: 'User',
  entityId,
});

/** True when the user was de-identified. One indexed audit lookup. */
export async function isDeIdentified(db: AuditLogReader, companyId: string, userId: string): Promise<boolean> {
  return (await db.auditLog.count({ where: anonymisedRows(companyId, userId) })) > 0;
}

/** The de-identified ones among `userIds`, in one query (for a list). */
export async function deIdentifiedAmong(db: AuditLogReader, companyId: string, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await db.auditLog.findMany({ where: anonymisedRows(companyId, { in: [...userIds] }), select: { entityId: true } });
  return new Set(rows.map((r) => r.entityId).filter((id): id is string => id !== null));
}
