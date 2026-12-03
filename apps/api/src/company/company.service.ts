import { Injectable } from '@nestjs/common';
import type { UpdateCompanyInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';

/** What GET and PATCH /company return: the name and the settings every day computation reads. */
const COMPANY_SELECT = {
  name: true,
  timezone: true,
  backdateLimitDays: true,
  expiryAlertDays: true,
  transferOverdueDays: true,
  hiddenIssueFields: true,
} as const;

/**
 * The caller's own company (D-024). RLS and the tenant extension scope every read to it, so no
 * id is taken from the request.
 */
@Injectable()
export class CompanyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  get() {
    return this.prisma.db.company.findFirstOrThrow({ select: COMPANY_SELECT });
  }

  /** Audited inside the request transaction with the changed fields only, before and after. */
  async update(input: UpdateCompanyInput) {
    const { companyId } = currentTenant();
    const before = await this.get();
    const after = await this.prisma.db.company.update({ where: { id: companyId }, data: input, select: COMPANY_SELECT });
    const changed = (Object.keys(input) as (keyof UpdateCompanyInput)[]).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    if (changed.length > 0) {
      await this.audit.record({
        action: 'COMPANY_UPDATED',
        entity: 'Company',
        entityId: companyId,
        before: Object.fromEntries(changed.map((key) => [key, before[key]])),
        after: Object.fromEntries(changed.map((key) => [key, after[key]])),
      });
    }
    return after;
  }
}
