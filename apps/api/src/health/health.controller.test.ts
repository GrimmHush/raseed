import * as env from '../config/env';
import type { PrismaService } from '../prisma/prisma.service';
import { HealthController, READINESS_DB_TIMEOUT_MS } from './health.controller';

function controller(query: jest.Mock = jest.fn().mockResolvedValue([{ name: 'raseed_dev' }])): HealthController {
  return new HealthController({ raw: { $queryRaw: query } } as unknown as PrismaService);
}

function res(): { status: jest.Mock } {
  return { status: jest.fn() };
}

function asEnvironment(nodeEnv: 'production' | 'development'): void {
  jest.spyOn(env, 'getEnv').mockReturnValue({ NODE_ENV: nodeEnv } as ReturnType<typeof env.getEnv>);
}

describe('HealthController.check', () => {
  afterEach(() => jest.restoreAllMocks());

  it('in production, reveals no database identity at all', async () => {
    asEnvironment('production');
    const body = await controller().check();
    expect(body).toEqual({ status: 'ok', db: 'up' });
    expect(Object.keys(body)).not.toContain('database');
  });

  it('outside production, reports the database name', async () => {
    asEnvironment('development');
    expect(await controller().check()).toEqual({ status: 'ok', db: 'up', database: 'raseed_dev' });
  });
});

describe('HealthController.live', () => {
  it('never touches prisma', () => {
    const query = jest.fn();
    expect(controller(query).live()).toEqual({ status: 'ok' });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('HealthController.ready', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('is ok when the database answers', async () => {
    const r = res();
    expect(await controller().ready(r as never)).toEqual({ status: 'ok', db: 'up' });
    expect(r.status).not.toHaveBeenCalled();
  });

  it('returns 503 with the exact body when the query rejects', async () => {
    const r = res();
    const body = await controller(jest.fn().mockRejectedValue(new Error('connection refused postgres://u:p@h/db'))).ready(r as never);
    expect(r.status).toHaveBeenCalledWith(503);
    expect(body).toEqual({ status: 'unavailable', db: 'down' });
  });

  it('returns 503 without waiting for a query that takes longer than 2000 ms', async () => {
    jest.useFakeTimers();
    const r = res();
    const pending = controller(jest.fn().mockReturnValue(new Promise(() => undefined))).ready(r as never);
    await jest.advanceTimersByTimeAsync(READINESS_DB_TIMEOUT_MS);
    expect(await pending).toEqual({ status: 'unavailable', db: 'down' });
    expect(r.status).toHaveBeenCalledWith(503);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears its timer when the query wins', async () => {
    jest.useFakeTimers();
    await controller().ready(res() as never);
    expect(jest.getTimerCount()).toBe(0);
  });
});
