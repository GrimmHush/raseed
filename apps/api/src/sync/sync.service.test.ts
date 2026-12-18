import { HttpStatus, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODES, type SyncCommand } from '@raseed/shared';
import type { Request } from 'express';
import { z, ZodError } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import type { AccessPayload } from '../auth/token.service';
import type { SubscriptionService } from '../billing/subscription.service';
import { DomainException } from '../common/errors/domain.exception';
import type { MovementsService } from '../movements/movements.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { TransfersService } from '../transfers/transfers.service';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import type { SyncCommandLedger } from './sync-command-ledger.service';
import { NO_TRANSFER_NAMED, namedResult, PayloadRejected, rejectionOf, rolesOf, SyncService } from './sync.service';

describe('rolesOf', () => {
  class Routes {
    @Roles('STOREKEEPER')
    guarded() {}
    open() {}
  }

  it("reads the route's own @Roles", () => {
    expect(rolesOf(new Reflector(), Routes.prototype.guarded)).toEqual(['STOREKEEPER']);
  });

  it('fails closed: a handler with no @Roles metadata refuses to build a command handler', () => {
    expect(() => rolesOf(new Reflector(), Routes.prototype.open)).toThrow(/declares no @Roles/);
  });
});

describe('rejectionOf', () => {
  it("maps the payload parse's PayloadRejected to VALIDATION_FAILED with paths and codes", () => {
    const parsed = z.object({ qty: z.string() }).safeParse({ qty: 1 });
    if (parsed.success) throw new Error('expected a failed parse');
    expect(rejectionOf('c1', new PayloadRejected(parsed.error))).toEqual({
      id: 'c1',
      status: 'REJECTED',
      code: ERROR_CODES.VALIDATION_FAILED,
      fields: [{ path: 'qty', code: 'invalid_type' }],
    });
  });

  it('a raw ZodError (thrown inside a service) is not a verdict: null, the batch stops', () => {
    expect(rejectionOf('c1', new ZodError([]))).toBeNull();
  });

  it('moves a details.fields list to fields and keeps the rest in details', () => {
    const error = new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
      fields: [{ path: 'occurredAt', code: 'custom' }],
      hint: 'x',
    });
    expect(rejectionOf('c1', error)).toEqual({
      id: 'c1',
      status: 'REJECTED',
      code: ERROR_CODES.VALIDATION_FAILED,
      fields: [{ path: 'occurredAt', code: 'custom' }],
      details: { hint: 'x' },
    });
  });

  it('keeps a non-array details.fields in details rather than dropping it', () => {
    const error = DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, { fields: 'qty', available: '1' });
    expect(rejectionOf('c1', error)).toEqual({
      id: 'c1',
      status: 'REJECTED',
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      details: { fields: 'qty', available: '1' },
    });
  });

  it('a 5xx, a 401 or an unknown error is not a verdict', () => {
    expect(rejectionOf('c1', new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR))).toBeNull();
    expect(rejectionOf('c1', DomainException.unauthenticated())).toBeNull();
    expect(rejectionOf('c1', new Error('db down'))).toBeNull();
  });
});

describe('namedResult (Ruling T1b-b)', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it("TRANSFER_RECEIVE names its payload's transferId", () => {
    expect(namedResult('TRANSFER_RECEIVE', { transferId: id })).toBe(id);
  });

  it.each([[{}], [{ transferId: 123 }], [{ transferId: null }], [null], ['text']])(
    'a TRANSFER_RECEIVE payload %j with no string transferId names the sentinel, which no uuid equals',
    (payload) => {
      expect(namedResult('TRANSFER_RECEIVE', payload)).toBe(NO_TRANSFER_NAMED);
      expect(z.string().uuid().safeParse(NO_TRANSFER_NAMED).success).toBe(false);
    },
  );

  it('other types name nothing', () => {
    expect(namedResult('RECEIPT', { transferId: id })).toBeUndefined();
  });
});

describe('SyncService.run: an unexpected failure is logged without the raw Prisma message (M9 safe errors)', () => {
  it('stops the batch and logs the class and code, never the argument values', async () => {
    const prismaError = Object.assign(
      new Error('Invalid `prisma.movement.create()` invocation:\n{ data: { note: "for Wanjiru Kamau +254712345678" } }'),
      { name: 'PrismaClientKnownRequestError', code: 'P2034' },
    );
    const runInTenant = jest
      .fn()
      .mockResolvedValueOnce(undefined) // the session check before the loop
      .mockRejectedValueOnce(prismaError); // the first command's transaction
    const service = new SyncService(
      { runInTenant } as unknown as PrismaService,
      {} as SyncCommandLedger,
      {} as MovementsService,
      {} as TransfersService,
      new Reflector(),
      {} as SubscriptionService,
    );
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const info = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      const auth = {
        sub: '10000000-0000-4000-8000-000000000001',
        cid: '20000000-0000-4000-8000-000000000001',
        role: 'STOREKEEPER',
        did: 'device-a',
      } as unknown as AccessPayload;
      const commands = [
        { id: 'a0000000-0000-4000-8000-000000000001', type: 'RECEIPT', payload: {} },
        { id: 'a0000000-0000-4000-8000-000000000002', type: 'RECEIPT', payload: {} },
      ] as unknown as SyncCommand[];
      const results = await service.run(commands, { requestId: 'req-1' } as unknown as Request, auth);

      expect(results).toEqual([]);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged.mock.calls[0]![0]).toContain('batch stopped');
      const trace = logged.mock.calls[0]![1] as string;
      expect(trace.startsWith('PrismaClientKnownRequestError: PrismaClientKnownRequestError code=P2034')).toBe(true);
      expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Wanjiru|254712345678|prisma\.movement/);
    } finally {
      logged.mockRestore();
      info.mockRestore();
    }
  });
});

describe('SyncService.run: one "sync batch" info line per batch (M16, audit-16 L19)', () => {
  const auth = {
    sub: '10000000-0000-4000-8000-000000000001',
    cid: '20000000-0000-4000-8000-000000000001',
    role: 'STOREKEEPER',
    did: 'device-a',
  } as unknown as AccessPayload;

  it('counts applied, duplicate and rejected, carries companyId and userId, and no payload text', async () => {
    const runInTenant = jest
      .fn()
      .mockResolvedValueOnce(undefined) // the session check before the loop
      .mockResolvedValueOnce({ duplicate: false, resultId: 'r1' })
      .mockResolvedValueOnce({ duplicate: true, resultId: 'r2' })
      .mockRejectedValueOnce(DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, { available: '1' }));
    const service = new SyncService(
      { runInTenant } as unknown as PrismaService,
      {} as SyncCommandLedger,
      {} as MovementsService,
      {} as TransfersService,
      new Reflector(),
      {} as SubscriptionService,
    );
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      const secret = { note: 'Cement for Wanjiru Kamau', supplier: 'Bamburi Ltd', supervisor: 'Otieno' };
      const commands = [
        { id: 'a0000000-0000-4000-8000-000000000001', type: 'RECEIPT', payload: secret },
        { id: 'a0000000-0000-4000-8000-000000000002', type: 'RECEIPT', payload: secret },
        { id: 'a0000000-0000-4000-8000-000000000003', type: 'ISSUE', payload: secret },
        { id: 'a0000000-0000-4000-8000-000000000004', type: 'NOT_A_TYPE', payload: secret },
      ] as unknown as SyncCommand[];
      const results = await service.run(commands, { requestId: 'req-1' } as unknown as Request, auth);

      expect(results.map((r) => r.status)).toEqual(['APPLIED', 'DUPLICATE', 'REJECTED', 'REJECTED']);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]![0]).toEqual({
        msg: 'sync batch',
        applied: 1,
        rejected: 2,
        duplicate: 1,
        companyId: auth.cid,
        userId: auth.sub,
      });
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/Wanjiru|Bamburi|Otieno|Cement/);
    } finally {
      log.mockRestore();
    }
  });
});

describe('SyncService.run: an auth-aborted batch is still logged (M17 T10a)', () => {
  it('logs "sync batch" with aborted: true and no counts when the pre-loop session check throws, and rethrows', async () => {
    const failure = new Error('session replaced');
    const runInTenant = jest.fn().mockRejectedValueOnce(failure);
    const service = new SyncService(
      { runInTenant } as unknown as PrismaService,
      {} as SyncCommandLedger,
      {} as MovementsService,
      {} as TransfersService,
      new Reflector(),
      {} as SubscriptionService,
    );
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      const auth = { sub: '10000000-0000-4000-8000-000000000001', cid: '20000000-0000-4000-8000-000000000001', role: 'STOREKEEPER', did: 'device-a' } as unknown as AccessPayload;
      const commands = [{ id: 'a0000000-0000-4000-8000-000000000001', type: 'RECEIPT', payload: {} }] as unknown as SyncCommand[];
      await expect(service.run(commands, { requestId: 'req-1' } as unknown as Request, auth)).rejects.toBe(failure);
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0]![0]).toEqual({ msg: 'sync batch', applied: 0, rejected: 0, duplicate: 0, companyId: auth.cid, userId: auth.sub, aborted: true });
    } finally {
      log.mockRestore();
    }
  });
});

describe('SyncService.run: a session failure inside the loop aborts the batch (M18, carry T-sync)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('the first command APPLIED, the second\'s verifyCommitting throws: rethrown, the third never runs, and the line is { applied: 1, aborted: true }', async () => {
    const failure = new Error('session replaced mid-batch');
    const verifyCommitting = jest.spyOn(TenantSessionCheck, 'verifyCommitting').mockRejectedValue(failure);
    const runInTenant = jest
      .fn()
      .mockResolvedValueOnce(undefined) // the session check before the loop
      .mockResolvedValueOnce({ duplicate: false, resultId: 'r1' }) // the first command, applied
      .mockImplementationOnce((_context: unknown, fn: (db: unknown) => Promise<unknown>) => fn({})); // the second: its own check throws
    const service = new SyncService(
      { runInTenant } as unknown as PrismaService,
      {} as SyncCommandLedger,
      {} as MovementsService,
      {} as TransfersService,
      new Reflector(),
      {} as SubscriptionService,
    );
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const auth = { sub: '10000000-0000-4000-8000-000000000001', cid: '20000000-0000-4000-8000-000000000001', role: 'STOREKEEPER', did: 'device-a' } as unknown as AccessPayload;
    const commands = [
      { id: 'a0000000-0000-4000-8000-000000000001', type: 'RECEIPT', payload: {} },
      { id: 'a0000000-0000-4000-8000-000000000002', type: 'RECEIPT', payload: {} },
      { id: 'a0000000-0000-4000-8000-000000000003', type: 'RECEIPT', payload: {} },
    ] as unknown as SyncCommand[];

    // The session failure itself is rethrown (the request answers 401), not swallowed as a stopped batch.
    await expect(service.run(commands, { requestId: 'req-1' } as unknown as Request, auth)).rejects.toBe(failure);
    expect(verifyCommitting).toHaveBeenCalledTimes(1);
    expect(runInTenant).toHaveBeenCalledTimes(3);
    expect(error).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toEqual({ msg: 'sync batch', applied: 1, rejected: 0, duplicate: 0, companyId: auth.cid, userId: auth.sub, aborted: true });
  });
});
