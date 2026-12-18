import { Body, Controller, HttpCode, Injectable, Logger, Post, type CanActivate, type ExecutionContext, type INestApplication, type PipeTransform } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { SubscriptionService } from '../billing/subscription.service';
import { ContinuedUseService } from '../legal/continued-use.service';
import { PrismaService } from '../prisma/prisma.service';
import { AfterCommitEffect, AfterCommitInterceptor } from '../reports/pdf/after-commit';
import { currentTenant, tenantStorage, type TenantContext } from './tenant-context';
import { TenantSessionCheck } from './tenant-session-check';
import { TenantTransactionInterceptor } from './tenant-transaction.interceptor';
import { RetryOnDeadlock, TenantTransactionTimeout } from './transaction-timeout.decorator';
import type { TenantDb } from './tenant.extension';

/**
 * M18 (ruling M18-d, D-171): the mechanism `@RetryOnDeadlock()` relies on, with no database. The two real interceptors
 * run in the app's order (AfterCommitInterceptor outer); `PrismaService.runInTenant` is the real method, its retry loop
 * included, over a stand-in for one transaction. Each attempt's "transaction" is a fresh object in `tenantStorage`,
 * and its first statement fails as Prisma reports a deadlock (P2034) on attempt 1 when the test says so.
 *
 * What it shows: with the flag, a deadlock re-runs the session check, the pipe and the handler in the new attempt's
 * context, and the after-commit effect runs once, with the committed attempt's value. Without it, the deadlock is a 500,
 * the handler ran once and no effect runs. `test/deadlock-retry.e2e-spec.ts` shows the same against Postgres.
 */

/** What one request did, attempt by attempt. */
const seen = {
  pipeRuns: 0,
  handlerDbs: [] as unknown[],
  effects: [] as number[],
  timeouts: [] as number[],
};

/** The stand-in transaction: `query` is the handler's first statement. */
class FakeTx {
  constructor(
    readonly attempt: number,
    private readonly deadlocks: boolean,
  ) {}

  async query(): Promise<void> {
    if (this.deadlocks) throw Object.assign(new Error('Transaction failed due to a write conflict or a deadlock'), { code: 'P2034' });
  }
}

/** Set per test: whether attempt 1 of the next request deadlocks. `attempts` counts the request's transactions. */
let deadlockFirstAttempt = true;
let attempts = 0;

/** The real `runInTenant` (its retry loop), over `transactionOnce` replaced by the stand-in. */
function prismaStub(): PrismaService {
  const prisma = Object.create(PrismaService.prototype) as PrismaService;
  Object.assign(prisma, {
    logger: new Logger('PrismaService'),
    // No pools to open.
    onModuleInit: async () => undefined,
    transactionOnce: (partial: Omit<TenantContext, 'db'>, fn: (db: TenantDb) => Promise<unknown>, timeoutMs: number) => {
      attempts += 1;
      seen.timeouts.push(timeoutMs);
      const db = new FakeTx(attempts, deadlockFirstAttempt && attempts === 1) as unknown as TenantDb;
      return tenantStorage.run({ ...partial, db }, () => fn(db));
    },
  });
  return prisma;
}

class CountingPipe implements PipeTransform {
  transform(value: unknown) {
    seen.pipeRuns += 1;
    return value;
  }
}

const COMPANY = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';

/** Stands in for the JWT guard: a signed-in manager. */
@Injectable()
class FakeAuth implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    req.auth = { sub: USER, cid: COMPANY, role: 'MANAGEMENT', hpid: null, sv: 1, did: 'device' };
    return true;
  }
}

@Controller()
class RetryProbe {
  private async run() {
    const db = currentTenant().db as unknown as FakeTx;
    seen.handlerDbs.push(db);
    await db.query();
    const attempt = db.attempt;
    return new AfterCommitEffect({ attempt }, () => {
      seen.effects.push(attempt);
    });
  }

  /**
   * The cancel's shape (billing.controller.ts): the effect is built first, then a later statement in the same attempt
   * deadlocks. Attempt 1's effect is dropped with its transaction; only the committed attempt's runs.
   */
  @Post('built-then-deadlock')
  @HttpCode(200)
  @RetryOnDeadlock()
  async builtThenDeadlock(@Body(new CountingPipe()) _body: unknown) {
    const db = currentTenant().db as unknown as FakeTx;
    seen.handlerDbs.push(db);
    const attempt = db.attempt;
    const answer = new AfterCommitEffect({ attempt }, () => {
      seen.effects.push(attempt);
    });
    await db.query();
    return answer;
  }

  @Post('flagged')
  @HttpCode(200)
  @RetryOnDeadlock()
  flagged(@Body(new CountingPipe()) _body: unknown) {
    return this.run();
  }

  @Post('plain')
  @HttpCode(200)
  plain(@Body(new CountingPipe()) _body: unknown) {
    return this.run();
  }

  @Post('flagged-long')
  @HttpCode(200)
  @RetryOnDeadlock()
  @TenantTransactionTimeout(60_000)
  flaggedLong(@Body(new CountingPipe()) _body: unknown) {
    return this.run();
  }
}

describe('TenantTransactionInterceptor with @RetryOnDeadlock() (M18-d, D-171)', () => {
  let app: INestApplication;
  const record = jest.fn(async () => undefined);
  let verify: jest.SpyInstance;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RetryProbe],
      providers: [
        // The app's order (app.module.ts): AfterCommitInterceptor first, so it is the outer one.
        { provide: APP_INTERCEPTOR, useClass: AfterCommitInterceptor },
        { provide: APP_INTERCEPTOR, useClass: TenantTransactionInterceptor },
        { provide: APP_GUARD, useClass: FakeAuth },
        { provide: PrismaService, useFactory: prismaStub },
        { provide: SubscriptionService, useValue: {} },
        { provide: ContinuedUseService, useValue: { record } },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });
  afterAll(() => app.close());

  beforeEach(() => {
    seen.pipeRuns = 0;
    seen.handlerDbs = [];
    seen.effects = [];
    seen.timeouts = [];
    deadlockFirstAttempt = true;
    attempts = 0;
    verify = jest.spyOn(TenantSessionCheck, 'verifyCommitting').mockResolvedValue(null);
  });
  afterEach(() => verify.mockRestore());

  const handlerAttempts = () => (seen.handlerDbs as FakeTx[]).map((db) => db.attempt);

  it('flagged: a deadlock re-runs the check, the pipe and the handler in a new transaction; the effect runs once, for the committed attempt', async () => {
    const res = await request(app.getHttpServer()).post('/flagged').send({}).expect(200);
    expect(handlerAttempts()).toEqual([1, 2]);
    // The second run saw the second attempt's transaction in tenantStorage, not the first's.
    expect(seen.handlerDbs[0]).not.toBe(seen.handlerDbs[1]);
    expect(seen.pipeRuns).toBe(2);
    expect(verify).toHaveBeenCalledTimes(2);
    expect(res.body).toEqual({ attempt: 2 });
    expect(seen.effects).toEqual([2]);
    // Continued use is recorded once, after the request's transaction settled.
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('without the flag: the deadlock is a 500, the handler ran once and no effect runs', async () => {
    await request(app.getHttpServer()).post('/plain').send({}).expect(500);
    expect(handlerAttempts()).toEqual([1]);
    expect(seen.pipeRuns).toBe(1);
    expect(seen.effects).toEqual([]);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('flagged, no deadlock: one run, one effect', async () => {
    deadlockFirstAttempt = false;
    const res = await request(app.getHttpServer()).post('/flagged').send({}).expect(200);
    expect(handlerAttempts()).toEqual([1]);
    expect(res.body).toEqual({ attempt: 1 });
    expect(seen.effects).toEqual([1]);
  });

  it('an effect built before a later statement deadlocks: only the committed attempt`s effect runs, once', async () => {
    const res = await request(app.getHttpServer()).post('/built-then-deadlock').send({}).expect(200);
    expect(handlerAttempts()).toEqual([1, 2]);
    expect(res.body).toEqual({ attempt: 2 });
    // Attempt 1's effect was built but never ran: a send moved inside the transaction would show [1, 2] here.
    expect(seen.effects).toEqual([2]);
  });

  it('the flag keeps the route timeout: each attempt runs with it', async () => {
    await request(app.getHttpServer()).post('/flagged-long').send({}).expect(200);
    expect(seen.timeouts).toEqual([60_000, 60_000]);
    expect(seen.effects).toEqual([2]);
  });
});
