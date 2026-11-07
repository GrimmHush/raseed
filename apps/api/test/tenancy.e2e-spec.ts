import { Test } from '@nestjs/testing';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('PrismaService.runInTenant', () => {
  let prisma: PrismaService;
  const companyA = randomUUID();
  const companyB = randomUUID();

  // The extension injects companyId at runtime, but Prisma's static create type
  // still demands it, so the assertion is confined to this one helper.
  const newProject = (name: string) => ({ name }) as Prisma.ProjectUncheckedCreateInput;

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

  it('creates rows with companyId injected, without the caller passing it', async () => {
    const project = await prisma.runInTenant(ctx(companyA), (db) => db.project.findFirstOrThrow({}));
    expect(project.companyId).toBe(companyA);
  });

  it('returns only the current company projects', async () => {
    const projects = await prisma.runInTenant(ctx(companyA), (db) => db.project.findMany({}));
    expect(projects).toHaveLength(1);
    expect(projects[0]?.companyId).toBe(companyA);
  });

  it('overrides a caller-supplied companyId filter, so another company rows never come back', async () => {
    const projects = await prisma.runInTenant(ctx(companyA), (db) =>
      db.project.findMany({ where: { companyId: companyB } }),
    );
    // The extension replaces the forged filter with the real company, so the
    // caller gets its own rows -- and never company B's.
    expect(projects.length).toBeGreaterThan(0);
    expect(projects.every((p) => p.companyId === companyA)).toBe(true);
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
