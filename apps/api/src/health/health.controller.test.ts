import * as env from '../config/env';
import type { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

function controller(): HealthController {
  const raw = { $queryRaw: jest.fn().mockResolvedValue([{ name: 'raseed_dev' }]) };
  return new HealthController({ raw } as unknown as PrismaService);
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
