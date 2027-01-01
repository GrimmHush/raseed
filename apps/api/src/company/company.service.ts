import { Injectable } from '@nestjs/common';
import { ERROR_CODES, type UpdateCompanyInput } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { BUMP_VERSION, expectVersion, staleWrite } from '../common/errors/stale-write';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';

/** What GET and PATCH /company return: the name and the settings every day computation reads. */
const COMPANY_SELECT = {
  name: true,
  timezone: true,
  currency: true,
  backdateLimitDays: true,
  expiryAlertDays: true,
  transferOverdueDays: true,
  hiddenIssueFields: true,
  autoItemCodes: true,
  /** M15 (O8, D-128): sent back with a save; PATCH answers 409 STALE_WRITE when it is no longer the row's. */
  version: true,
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
    private readonly entitlements: EntitlementsService,
  ) {}

  /** `currencyLocked`: the first movement fixes the currency (R7), so the form can say so before a save is refused. */
  async get() {
    const company = await this.prisma.db.company.findFirstOrThrow({ select: COMPANY_SELECT });
    const movement = await this.prisma.db.movement.findFirst({ select: { id: true } });
    return { ...company, currencyLocked: movement !== null };
  }

  /**
   * Audited inside the request transaction with the changed fields only, before and after. O8 (D-128): written only
   * while the row still has the `version` the client sent, if it sent one (409 STALE_WRITE otherwise), and every save
   * bumps it. Nothing else bumps it: invoice numbering and the platform's country edit write this row too, and must
   * not make an open settings form stale.
   */
  async update(input: UpdateCompanyInput) {
    const { companyId } = currentTenant();
    const { version: expected, ...settings } = input;
    // R7: the currency is a label with no conversion, so it may change only while the company has no
    // movements. The company lock serialises concurrent settings updates; movement creation does not
    // take it (T7-a), and a movement committing concurrently is harmless because the currency is only
    // a label and no amount is converted.
    if (input.currency !== undefined) {
      await this.entitlements.lockCompany();
      const current = await this.prisma.db.company.findFirstOrThrow({ select: { currency: true } });
      if (input.currency !== current.currency) {
        const movements = await this.prisma.db.movement.count();
        if (movements > 0) throw DomainException.conflict(ERROR_CODES.CURRENCY_LOCKED, { movements });
      }
    }
    const data = settingsOf(settings);
    const before = await this.get();
    const { count } = await this.prisma.db.company.updateMany({
      where: { id: companyId, ...expectVersion(expected) },
      data: { ...data, ...BUMP_VERSION },
    });
    if (count === 0) throw staleWrite(await this.get());
    const after = await this.get();
    const changed = (Object.keys(data) as (keyof CompanySettingsInput)[]).filter(
      (key) => data[key] !== undefined && JSON.stringify(before[key]) !== JSON.stringify(after[key]),
    );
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

/** The settings a save writes. `version` is its precondition (D-128), never a value written from the input. */
type CompanySettingsInput = Omit<UpdateCompanyInput, 'version'>;

/**
 * The columns PATCH /company may write, each named (audit-10 item 2): the row is never written from the input object
 * itself, so a key the schema did not name (or a future `.passthrough()`) cannot reach `nextInvoiceNumber`,
 * `signupEmailKey` or any other column. The mapped type makes a field added to `updateCompanySchema` a compile error
 * here until it is listed.
 */
function settingsOf(input: CompanySettingsInput): { [K in keyof Required<CompanySettingsInput>]: CompanySettingsInput[K] } {
  return {
    name: input.name,
    timezone: input.timezone,
    currency: input.currency,
    backdateLimitDays: input.backdateLimitDays,
    expiryAlertDays: input.expiryAlertDays,
    transferOverdueDays: input.transferOverdueDays,
    hiddenIssueFields: input.hiddenIssueFields,
    autoItemCodes: input.autoItemCodes,
  };
}
