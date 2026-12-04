import { Test } from '@nestjs/testing';
import type { Prisma } from '@prisma/client';
import { tenantCreate } from '../src/tenancy/tenant-create';
import { randomUUID } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('PrismaService.runInTenant', () => {
  let prisma: PrismaService;
  const companyA = randomUUID();
  const companyB = randomUUID();

  const newProject = (name: string) => tenantCreate<Prisma.ProjectUncheckedCreateInput>({ name });

  const ctx = (companyId: string) => ({
    companyId,
    userId: randomUUID(),
    role: 'MANAGEMENT' as const,
    homeProjectId: null,
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);

    for (const id of [companyA, companyB]) {
      await prisma.runInTenant(ctx(id), async (db) => {
        await db.company.create({ data: { id, name: `Company ${id.slice(0, 4)}` } });
        await db.project.create({ data: newProject('Site 1') });
      });
    }
  });

  afterAll(async () => {
    for (const id of [companyA, companyB]) {
      await prisma.runInTenant(ctx(id), async (db) => {
        await db.company.deleteMany({});
      });
    }
    await prisma.onModuleDestroy();
  });

  it('honours opts.timeoutMs (D-039): a 100 ms transaction outlived by its work is rolled back with an error', async () => {
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await expect(
      prisma.runInTenant(
        ctx(companyA),
        async (db) => {
          await pause(400);
          return db.project.count();
        },
        { timeoutMs: 100 },
      ),
    ).rejects.toThrow();
    // The same work fits the default.
    await expect(
      prisma.runInTenant(ctx(companyA), async (db) => {
        await pause(400);
        return db.project.count();
      }),
    ).resolves.toBe(1);
  });

  it('creates rows with companyId injected, without the caller passing it', async () => {
    const project = await prisma.runInTenant(ctx(companyA), (db) => db.project.findFirstOrThrow({}));
    expect(project.companyId).toBe(companyA);
  });

  it('returns only the current company projects', async () => {
    const projects = await prisma.runInTenant(ctx(companyA), (db) => db.project.findMany({}));
    expect(projects).toHaveLength(1);
    expect(projects[0]?.companyId).toBe(companyA);
  });

  it('rejects a caller-supplied companyId filter for another company', async () => {
    await expect(
      prisma.runInTenant(ctx(companyA), (db) => db.project.findMany({ where: { companyId: companyB } })),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
  });

  it('cannot update another company row even by its primary key', async () => {
    const target = await prisma.runInTenant(ctx(companyB), (db) => db.project.findFirstOrThrow({}));
    await expect(
      prisma.runInTenant(ctx(companyA), (db) =>
        db.project.update({ where: { id: target.id }, data: { name: 'hijacked' } }),
      ),
    ).rejects.toMatchObject({ code: 'P2025' });

    const unchanged = await prisma.runInTenant(ctx(companyB), (db) =>
      db.project.findUniqueOrThrow({ where: { id: target.id } }),
    );
    expect(unchanged.name).toBe('Site 1');
  });

  it('rejects updateMany and deleteMany with a foreign companyId, leaving the caller own rows intact', async () => {
    await expect(
      prisma.runInTenant(ctx(companyA), (db) =>
        db.project.updateMany({ where: { companyId: companyB }, data: { name: 'REWRITTEN' } }),
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
    await expect(
      prisma.runInTenant(ctx(companyA), (db) => db.project.deleteMany({ where: { companyId: companyB } })),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });

    const mine = await prisma.runInTenant(ctx(companyA), (db) => db.project.findMany({}));
    expect(mine.map((p) => p.name)).toEqual(['Site 1']);
  });

  it('cannot read another company row by primary key', async () => {
    const target = await prisma.runInTenant(ctx(companyB), (db) => db.project.findFirstOrThrow({}));
    const found = await prisma.runInTenant(ctx(companyA), (db) =>
      db.project.findUnique({ where: { id: target.id } }),
    );
    expect(found).toBeNull();
  });

  it('throws TENANT_CONTEXT_MISSING when a tenant model is touched with no context', async () => {
    // `db` is a getter, so it throws synchronously rather than returning a rejected promise.
    expect(() => prisma.db).toThrow(
      expect.objectContaining({ code: ERROR_CODES.TENANT_CONTEXT_MISSING }),
    );
  });

  it('reads the global plans table without any tenant context', async () => {
    await expect(prisma.raw.plan.findMany()).resolves.toEqual(expect.any(Array));
  });

  it('rolls the whole request back when the handler throws', async () => {
    await expect(
      prisma.runInTenant(ctx(companyA), async (db) => {
        await db.project.create({ data: newProject('Doomed') });
        throw new Error('handler failed');
      }),
    ).rejects.toThrow('handler failed');

    const names = await prisma.runInTenant(ctx(companyA), (db) =>
      db.project.findMany({ select: { name: true } }),
    );
    expect(names.map((n) => n.name)).not.toContain('Doomed');
  });
});
