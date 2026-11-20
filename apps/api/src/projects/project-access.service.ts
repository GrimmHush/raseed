import { Injectable } from '@nestjs/common';
import { COMPANY_WIDE_ROLES, ERROR_CODES, ProjectStatus } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';

/**
 * The single project-scoping rule (HANDOVER section 4). Company-wide roles
 * (STORES_MANAGER, MANAGEMENT) reach every project; STOREKEEPER and ACCOUNTANT
 * reach only their homeProjectId (Q2).
 *
 * Role and homeProjectId come from currentTenant(), not from the request: the
 * interceptor has already checked both against the user row this request, which
 * is the only reason they can be trusted. Everything here fails closed: a null
 * role (unresolved context) or a scoped role with no home project reaches nothing.
 */
@Injectable()
export class ProjectAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Throws FORBIDDEN. A company-wide role passes without a lookup, so this does
   * NOT prove the project exists: the caller's own query does (RLS hides other
   * tenants' rows, which therefore read as NOT_FOUND, never FORBIDDEN).
   */
  async assertCanAccess(projectId: string): Promise<void> {
    const { role, homeProjectId } = currentTenant();
    if (role === null) throw DomainException.forbidden();
    if (COMPANY_WIDE_ROLES.includes(role)) return;
    if (homeProjectId === null || homeProjectId !== projectId) throw DomainException.forbidden();
  }

  /**
   * Spread into a `where` on any model with a `projectId` column. Empty means
   * every project in the company. Throws FORBIDDEN for a scoped user with no home
   * project instead of returning `{}`, which would read as "everything".
   */
  scopeFilter(): { projectId?: string } {
    const { role, homeProjectId } = currentTenant();
    if (role === null) throw DomainException.forbidden();
    if (COMPANY_WIDE_ROLES.includes(role)) return {};
    if (homeProjectId === null) throw DomainException.forbidden();
    return { projectId: homeProjectId };
  }

  /**
   * THE read-scope rule for a view that is either one project or the consolidated one (the item
   * card, the stock balance and every report, D-031). Returns the project and its name, or nulls
   * for the consolidated view.
   *
   * A named project must be reachable by the caller (FORBIDDEN otherwise) and must exist in their
   * company (NOT_FOUND otherwise: RLS hides other tenants' rows, so a foreign id is
   * indistinguishable from a missing one).
   *
   * No project means "every project", which HANDOVER section 4 reserves for company-wide roles. A
   * STOREKEEPER or ACCOUNTANT is refused rather than silently handed their home project: a figure
   * labelled consolidated that is really one site's is a wrong number, and the client already
   * knows the home project to ask for.
   */
  async resolveReadScope(projectId: string | undefined): Promise<{ projectId: string | null; projectName: string | null }> {
    if (projectId === undefined) {
      const { role } = currentTenant();
      if (role === null || !COMPANY_WIDE_ROLES.includes(role)) throw DomainException.forbidden();
      return { projectId: null, projectName: null };
    }
    await this.assertCanAccess(projectId);
    const project = await this.prisma.db.project.findFirst({ where: { id: projectId }, select: { name: true } });
    if (!project) throw DomainException.notFound('project');
    return { projectId, projectName: project.name };
  }

  /** Throws NOT_FOUND for an unknown project, PROJECT_ARCHIVED for an archived one. Call before any write that targets a project. */
  async assertWritable(projectId: string): Promise<void> {
    const project = await this.prisma.db.project.findFirst({
      where: { id: projectId },
      select: { status: true },
    });
    if (!project) throw DomainException.notFound('project');
    if (project.status === ProjectStatus.ARCHIVED) {
      throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId });
    }
  }
}
