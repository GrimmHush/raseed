import { ERROR_CODES, Role, type RoleValue } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import type { PrismaService } from '../prisma/prisma.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { ProjectAccessService } from './project-access.service';

const HOME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function inContext<T>(role: RoleValue | null, homeProjectId: string | null, fn: () => T): T {
  const ctx = { companyId: 'c', userId: 'u', role, homeProjectId, db: {} } as unknown as TenantContext;
  return tenantStorage.run(ctx, fn);
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainException ? e.code : String(e);
  }
  return undefined;
}

describe('ProjectAccessService', () => {
  const service = new ProjectAccessService({} as PrismaService);

  describe('assertCanAccess', () => {
    it.each([Role.MANAGEMENT, Role.STORES_MANAGER])('lets %s reach any project', async (role) => {
      await expect(inContext(role, null, () => service.assertCanAccess(OTHER))).resolves.toBeUndefined();
    });

    it.each([Role.STOREKEEPER, Role.ACCOUNTANT])('lets %s reach only its home project', async (role) => {
      await expect(inContext(role, HOME, () => service.assertCanAccess(HOME))).resolves.toBeUndefined();
      await expect(inContext(role, HOME, () => service.assertCanAccess(OTHER))).rejects.toMatchObject({
        code: ERROR_CODES.FORBIDDEN,
      });
    });

    it('refuses a scoped role with no home project', async () => {
      await expect(inContext(Role.STOREKEEPER, null, () => service.assertCanAccess(HOME))).rejects.toMatchObject({
        code: ERROR_CODES.FORBIDDEN,
      });
    });

    it('refuses an unresolved (null) role', async () => {
      await expect(inContext(null, null, () => service.assertCanAccess(HOME))).rejects.toMatchObject({
        code: ERROR_CODES.FORBIDDEN,
      });
    });
  });

  describe('scopeFilter', () => {
    it.each([Role.MANAGEMENT, Role.STORES_MANAGER])('is empty for %s', (role) => {
      expect(inContext(role, null, () => service.scopeFilter())).toEqual({});
    });

    it.each([Role.STOREKEEPER, Role.ACCOUNTANT])('pins %s to the home project', (role) => {
      expect(inContext(role, HOME, () => service.scopeFilter())).toEqual({ projectId: HOME });
    });

    it('throws rather than returning an everything-filter for a scoped role with no home project', () => {
      expect(codeOf(() => inContext(Role.ACCOUNTANT, null, () => service.scopeFilter()))).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('throws for an unresolved (null) role', () => {
      expect(codeOf(() => inContext(null, null, () => service.scopeFilter()))).toBe(ERROR_CODES.FORBIDDEN);
    });
  });

  describe('assertWritable', () => {
    const withProject = (row: { status: string } | null) => {
      const prisma = { db: { project: { findFirst: jest.fn().mockResolvedValue(row) } } } as unknown as PrismaService;
      return new ProjectAccessService(prisma);
    };

    it('passes an active project', async () => {
      await expect(inContext(Role.MANAGEMENT, null, () => withProject({ status: 'ACTIVE' }).assertWritable(HOME))).resolves.toBeUndefined();
    });

    it('throws PROJECT_ARCHIVED for an archived project', async () => {
      await expect(
        inContext(Role.MANAGEMENT, null, () => withProject({ status: 'ARCHIVED' }).assertWritable(HOME)),
      ).rejects.toMatchObject({ code: ERROR_CODES.PROJECT_ARCHIVED });
    });

    it('throws NOT_FOUND for a project the caller cannot see', async () => {
      await expect(
        inContext(Role.MANAGEMENT, null, () => withProject(null).assertWritable(HOME)),
      ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    });
  });
});
