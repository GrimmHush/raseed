import type { PrismaService } from '../prisma/prisma.service';
import { PlatformDirectoryService, UNAPPLIED_RESOLVED_ACTION } from './platform-directory.service';

describe('PlatformDirectoryService.findAdminSession (M7)', () => {
  it('selects only what the guard needs: never passwordHash', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'a', email: 'e', name: 'n', active: true, sessionVersion: 1 });
    const prisma = { unsafeCrossTenantPlatform: { platformAdmin: { findUnique } } } as unknown as PrismaService;
    await new PlatformDirectoryService(prisma).findAdminSession('a');
    const { select, where } = findUnique.mock.calls[0]![0] as { select: Record<string, boolean>; where: object };
    expect(where).toEqual({ id: 'a' });
    expect(Object.keys(select).sort()).toEqual(['active', 'email', 'id', 'name', 'sessionVersion']);
    expect(select).not.toHaveProperty('passwordHash');
  });
});

describe('PlatformDirectoryService.recordPlatformAudit (M10 Task 5)', () => {
  // Held in constants: the web's tenant audit-label scanner reads every quoted code after an `action:` key.
  const FAILED = 'PLATFORM_SIGN_IN_FAILED' as const;
  const SIGNED_IN = 'PLATFORM_SIGNED_IN' as const;

  it('is best-effort (D-009): a failed insert is logged at error and never thrown', async () => {
    const create = jest.fn().mockRejectedValue(new Error('audit store down'));
    const prisma = { unsafeCrossTenantPlatform: { platformAuditLog: { create } } } as unknown as PrismaService;
    const directory = new PlatformDirectoryService(prisma);
    const error = jest.spyOn((directory as unknown as { logger: { error: (o: unknown) => void } }).logger, 'error').mockImplementation(() => undefined);
    await expect(directory.recordPlatformAudit({ platformAdminId: null, action: FAILED, ip: '203.0.113.7' })).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ msg: 'platform audit write failed', action: FAILED, err: expect.stringContaining('audit store down') }),
    );
  });

  it("logs a Prisma error through safeTrace: its class and code, never the call's argument values (final review M1)", async () => {
    const prismaError = Object.assign(new Error('Invalid `create()` invocation: data: { ip: "203.0.113.99" }'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2003',
    });
    const create = jest.fn().mockRejectedValue(prismaError);
    const prisma = { unsafeCrossTenantPlatform: { platformAuditLog: { create } } } as unknown as PrismaService;
    const directory = new PlatformDirectoryService(prisma);
    const error = jest.spyOn((directory as unknown as { logger: { error: (o: unknown) => void } }).logger, 'error').mockImplementation(() => undefined);
    await directory.recordPlatformAudit({ platformAdminId: null, action: FAILED, ip: '203.0.113.99' });
    const logged = (error.mock.calls[0]![0] as { err: string }).err;
    expect(logged).toContain('PrismaClientKnownRequestError code=P2003');
    expect(logged).not.toContain('203.0.113.99');
  });

  it('writes the row as given, with absent optionals stored as null', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'x' });
    const prisma = { unsafeCrossTenantPlatform: { platformAuditLog: { create } } } as unknown as PrismaService;
    await new PlatformDirectoryService(prisma).recordPlatformAudit({ platformAdminId: 'a', action: SIGNED_IN });
    expect((create.mock.calls[0]![0] as { data: object }).data).toEqual({
      platformAdminId: 'a', action: SIGNED_IN, companyId: null, details: undefined, ip: null, requestId: null,
    });
  });
});

describe('PlatformDirectoryService.recordPlatformAuditStrict (M19 T4, M19-f)', () => {
  const OVERRIDDEN = 'SUBSCRIPTION_OVERRIDDEN' as const;

  it('rethrows a failed insert and logs nothing: the CLI reports it', async () => {
    const create = jest.fn().mockRejectedValue(new Error('audit store down'));
    const prisma = { unsafeCrossTenantPlatform: { platformAuditLog: { create } } } as unknown as PrismaService;
    const directory = new PlatformDirectoryService(prisma);
    const error = jest.spyOn((directory as unknown as { logger: { error: (o: unknown) => void } }).logger, 'error').mockImplementation(() => undefined);
    await expect(directory.recordPlatformAuditStrict({ platformAdminId: null, action: OVERRIDDEN, companyId: 'c' })).rejects.toThrow('audit store down');
    expect(error).not.toHaveBeenCalled();
    // The lenient write over the same failing store: logged, resolved.
    await expect(directory.recordPlatformAudit({ platformAdminId: null, action: OVERRIDDEN, companyId: 'c' })).resolves.toBeUndefined();
    expect(create).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ msg: 'platform audit write failed', action: OVERRIDDEN }));
  });

  it('writes the same row as the lenient write', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'x' });
    const prisma = { unsafeCrossTenantPlatform: { platformAuditLog: { create } } } as unknown as PrismaService;
    const details = { via: 'cli', by: 'op', reason: 'goodwill after the outage', ops: [], voidedInvoices: 0 };
    await new PlatformDirectoryService(prisma).recordPlatformAuditStrict({ platformAdminId: null, action: OVERRIDDEN, companyId: 'c', details });
    expect((create.mock.calls[0]![0] as { data: object }).data).toEqual({
      platformAdminId: null, action: OVERRIDDEN, companyId: 'c', details, ip: null, requestId: null,
    });
  });
});

describe('PlatformDirectoryService.findAttemptOwners (M15 Task 8, D-124)', () => {
  it('selects the reference and the company only, by provider and reference; none asked → no query', async () => {
    const findMany = jest.fn().mockResolvedValue([{ providerRef: 'rsd_a_1', companyId: 'c1' }]);
    const prisma = { unsafeCrossTenantPlatform: { paymentAttempt: { findMany } } } as unknown as PrismaService;
    const directory = new PlatformDirectoryService(prisma);
    expect(await directory.findAttemptOwners('paystack', ['rsd_a_1', 'ext_9'])).toEqual(new Map([['rsd_a_1', 'c1']]));
    expect(findMany).toHaveBeenCalledWith({
      where: { provider: 'paystack', providerRef: { in: ['rsd_a_1', 'ext_9'] } },
      select: { providerRef: true, companyId: true },
    });
    expect(await directory.findAttemptOwners('paystack', [])).toEqual(new Map());
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});

describe('PlatformDirectoryService: the unapplied-payment resolve marker (M16 Task 2)', () => {
  const entry = { platformAdminId: 'a', companyId: 'c', paymentId: 'p', invoiceId: 'i', note: 'refunded' };

  it('recordUnappliedResolution is NOT best-effort: a failed insert is thrown (the row is the resolved state)', async () => {
    const create = jest.fn().mockRejectedValue(new Error('audit store down'));
    const prisma = { unsafeCrossTenantPlatform: { platformAuditLog: { create } } } as unknown as PrismaService;
    await expect(new PlatformDirectoryService(prisma).recordUnappliedResolution(entry)).rejects.toThrow('audit store down');
  });

  it('recordUnappliedResolution writes the marker with the payment, its invoice and the note, and answers its time', async () => {
    const at = new Date('2027-03-01T08:00:00.000Z');
    const create = jest.fn().mockResolvedValue({ at });
    const prisma = { unsafeCrossTenantPlatform: { platformAuditLog: { create } } } as unknown as PrismaService;
    expect(await new PlatformDirectoryService(prisma).recordUnappliedResolution({ ...entry, ip: '203.0.113.7' })).toBe(at);
    expect(create).toHaveBeenCalledWith({
      data: {
        platformAdminId: 'a',
        action: UNAPPLIED_RESOLVED_ACTION,
        companyId: 'c',
        details: { paymentId: 'p', invoiceId: 'i', note: 'refunded' },
        ip: '203.0.113.7',
        requestId: null,
      },
      select: { at: true },
    });
  });

  it('listUnappliedResolutions: one company\'s markers by payment id, the earliest kept, odd details skipped; [] asks nothing', async () => {
    const t1 = new Date('2027-03-01T08:00:00.000Z');
    const t2 = new Date('2027-03-02T08:00:00.000Z');
    const findMany = jest.fn().mockResolvedValue([
      { at: t1, details: { paymentId: 'p1', note: 'first' } },
      { at: t2, details: { paymentId: 'p1', note: 'second' } },
      { at: t2, details: { paymentId: 'p2' } },
      { at: t2, details: { paymentId: 42 } },
      { at: t2, details: null },
    ]);
    const prisma = { unsafeCrossTenantPlatform: { platformAuditLog: { findMany } } } as unknown as PrismaService;
    const directory = new PlatformDirectoryService(prisma);
    expect(await directory.listUnappliedResolutions('c')).toEqual(
      new Map([
        ['p1', { at: t1, note: 'first' }],
        ['p2', { at: t2, note: null }],
      ]),
    );
    expect((findMany.mock.calls[0]![0] as { where: object }).where).toEqual({ action: UNAPPLIED_RESOLVED_ACTION, companyId: 'c' });
    await directory.listUnappliedResolutions('c', ['p1']);
    expect((findMany.mock.calls[1]![0] as { where: object }).where).toEqual({
      action: UNAPPLIED_RESOLVED_ACTION,
      companyId: 'c',
      OR: [{ details: { path: ['paymentId'], equals: 'p1' } }],
    });
    expect(await directory.listUnappliedResolutions('c', [])).toEqual(new Map());
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
