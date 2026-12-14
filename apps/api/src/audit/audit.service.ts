import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ERROR_CODES, type AuditListQuery } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  ip?: string;
  /**
   * Who acted. Omitted: the context user. An explicit null records a system actor, such as the
   * clock's subscription write-through (D-048, Ruling P-2).
   */
  actorId?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The position a page ended at, as an opaque (at, id) key: stable when newer rows arrive. Also the platform audit's. */
export function encodeCursor(row: { at: Date; id: string }): string {
  return Buffer.from(JSON.stringify([row.at.toISOString(), row.id])).toString('base64url');
}

/**
 * The (at, id) a cursor names; a malformed one is 422 VALIDATION_FAILED on `cursor`. The instant must be exactly the
 * ISO form `encodeCursor` writes, in years 2000 to 9999 (M15 Task 13 fix round 1): a forged year such as +275760 parses
 * in JavaScript but not in Prisma or Postgres, and would otherwise reach the query and answer 500.
 */
export function decodeCursor(cursor: string): { at: Date; id: string } {
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[];
    if (typeof at === 'string' && typeof id === 'string' && UUID.test(id)) {
      const date = new Date(at);
      const year = date.getUTCFullYear();
      if (!Number.isNaN(date.getTime()) && year >= 2000 && year <= 9999 && date.toISOString() === at) return { at: date, id };
    }
  } catch {
    // falls through to the refusal below
  }
  throw new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
    fields: [{ path: 'cursor', code: 'custom' }],
  });
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Writes an audit row inside the caller's transaction, so an audited change
   * and its audit row commit together or not at all (HANDOVER section 13).
   * companyId is injected by the tenancy extension.
   *
   * The context role is deliberately NOT read: on refresh and logout it is null
   * (unresolved), and audit_logs has no role column, so a guessed role can
   * never be written. If a role column is ever added, it must be written as
   * NULL when the context role is null -- never defaulted.
   */
  async record(entry: AuditEntry): Promise<void> {
    const tenant = currentTenant();
    await this.prisma.db.auditLog.create({
      data: tenantCreate<Prisma.AuditLogUncheckedCreateInput>({
        actorId: entry.actorId === undefined ? tenant.userId : entry.actorId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        before: entry.before,
        after: entry.after,
        deviceId: tenant.deviceId ?? null,
        requestId: tenant.requestId ?? null,
        // Default comes from the request context so no call site has to remember it.
        ip: entry.ip ?? tenant.ip ?? null,
      }),
    });
  }

  /** The filters `list` and `count` share; the cursor is the list's alone. */
  private filters(query: AuditListQuery): Prisma.AuditLogWhereInput {
    return {
      ...(query.entity ? { entity: query.entity } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.from || query.to
        ? { at: { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) } }
        : {}),
    };
  }

  /** How many rows `list` walks through for these filters (cursor and limit ignored). */
  count(query: AuditListQuery): Promise<number> {
    return this.prisma.db.auditLog.count({ where: this.filters(query) });
  }

  /** Newest first with an (at, id) keyset cursor. Tenancy extension + RLS scope the company. */
  async list(query: AuditListQuery) {
    const after = query.cursor ? decodeCursor(query.cursor) : null;
    const and: Prisma.AuditLogWhereInput[] = [];
    if (after) and.push({ OR: [{ at: { lt: after.at } }, { at: after.at, id: { lt: after.id } }] });
    const found = await this.prisma.db.auditLog.findMany({
      where: { ...this.filters(query), AND: and },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = found.slice(0, query.limit);

    const actorIds = [...new Set(page.map((r) => r.actorId).filter((id): id is string => id !== null))];
    const users = actorIds.length
      ? await this.prisma.db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(users.map((u) => [u.id, u.name]));

    return {
      rows: page.map((r) => ({
        id: r.id,
        at: r.at.toISOString(),
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        actor: r.actorId ? { id: r.actorId, name: names.get(r.actorId) ?? '' } : null,
        before: r.before,
        after: r.after,
        ip: r.ip,
        deviceId: r.deviceId,
      })),
      nextCursor: found.length > page.length ? encodeCursor(page[page.length - 1]!) : null,
    };
  }
}
