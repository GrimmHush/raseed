import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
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
        actorId: tenant.userId,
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
}
