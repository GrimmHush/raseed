import { MovementType, type RoleValue } from '@raseed/shared';
import type { ItemsService } from '../catalog/items.service';
import type { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { movementListQuerySchema } from './movement-list.query';
import { MovementListService, movementListWhere } from './movement-list.service';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '55555555-5555-4555-8555-555555555555';
const ITEM = '22222222-2222-4222-8222-222222222222';
const ROW = '33333333-3333-4333-8333-333333333333';
const at = (iso: string) => new Date(iso);

describe('movementListQuerySchema', () => {
  it('asks for 50 rows and no filter when nothing is sent', () => {
    expect(movementListQuerySchema.parse({})).toEqual({ limit: 50 });
  });

  it('takes every movement type and no other', () => {
    for (const type of Object.values(MovementType)) expect(movementListQuerySchema.parse({ type }).type).toBe(type);
    expect(movementListQuerySchema.safeParse({ type: 'LOST' }).success).toBe(false);
    expect(movementListQuerySchema.safeParse({ type: '' }).success).toBe(false);
  });

  it('takes one day, and refuses an instant and a window that ends before it starts', () => {
    expect(movementListQuerySchema.safeParse({ from: '2026-11-19', to: '2026-11-19' }).success).toBe(true);
    expect(movementListQuerySchema.safeParse({ from: '2026-11-19T00:00:00.000Z' }).success).toBe(false);
    const later = movementListQuerySchema.safeParse({ from: '2026-11-20', to: '2026-11-19' });
    expect(later.error?.issues[0]?.path).toEqual(['from']);
  });
});

describe('movementListWhere', () => {
  const none = { projectId: null, windowStart: null, windowEnd: null, after: null };
  const after = { id: ROW, occurredAt: at('2026-11-10T09:00:00.000Z'), createdAt: at('2026-11-11T09:00:00.000Z') };

  it('is empty with no filter: the tenant scope is the client extension\'s', () => {
    expect(movementListWhere(none)).toEqual({});
  });

  it('bounds the range at the cursor, which is what lets a later page start inside the index', () => {
    const where = movementListWhere({ ...none, windowStart: at('2026-11-01T00:00:00.000Z'), windowEnd: at('2026-11-30T20:59:59.999Z'), after });
    expect(where.occurredAt).toEqual({ gte: at('2026-11-01T00:00:00.000Z'), lte: after.occurredAt });
    expect(where.OR).toHaveLength(3);
  });

  it('keeps the window end when the cursor sits after it (a cursor sent with a narrower window)', () => {
    const windowEnd = at('2026-11-05T20:59:59.999Z');
    expect(movementListWhere({ ...none, windowEnd, after }).occurredAt).toEqual({ lte: windowEnd });
  });
});

describe('MovementListService scope', () => {
  const findMany = jest.fn(async (_args: { where: object }) => []);
  const prisma = {
    db: {
      company: { findFirstOrThrow: async () => ({ timezone: 'Africa/Nairobi' }) },
      project: { findFirst: async () => ({ name: 'Site' }) },
      movement: { findMany },
    },
  } as unknown as PrismaService;
  const items = { get: jest.fn(async () => ({})) };
  const service = new MovementListService(prisma, new ProjectAccessService(prisma), items as unknown as ItemsService);
  const list = (role: RoleValue, homeProjectId: string | null, query: object = {}) =>
    tenantStorage.run({ companyId: 'c', userId: 'u', role, homeProjectId } as unknown as TenantContext, () => service.list(movementListQuerySchema.parse(query)));
  const where = () => findMany.mock.calls.at(-1)![0].where;

  beforeEach(() => jest.clearAllMocks());

  it.each(['STORES_MANAGER', 'MANAGEMENT'] as const)('%s reads every project, or the one named', async (role) => {
    await list(role, null);
    expect(where()).toEqual({});
    await list(role, null, { projectId: P2 });
    expect(where()).toEqual({ projectId: P2 });
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT'] as const)('%s gets the home project unnamed, and no other', async (role) => {
    await list(role, P1);
    expect(where()).toEqual({ projectId: P1 });
    await expect(list(role, P1, { projectId: P2 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(list(role, null)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('looks the item up first, so an unknown one is its 404 and not an empty list', async () => {
    items.get.mockRejectedValueOnce(new Error('not found'));
    await expect(list('MANAGEMENT', null, { itemId: ITEM })).rejects.toThrow('not found');
    expect(findMany).not.toHaveBeenCalled();
  });

  it('turns company days into instants', async () => {
    await list('MANAGEMENT', null, { from: '2026-11-19', to: '2026-11-19' });
    expect(where()).toEqual({ occurredAt: { gte: at('2026-11-18T21:00:00.000Z'), lte: at('2026-11-19T20:59:59.999Z') } });
  });
});
