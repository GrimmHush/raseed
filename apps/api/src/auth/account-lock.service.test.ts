import { createHash } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import * as env from '../config/env';
import { AccountLockService } from './account-lock.service';
import type { PgThrottlerStorage } from './pg-throttler.storage';

const ID = '6f1c2d3e-4b5a-4c6d-8e7f-0123456789ab';
const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');

describe('AccountLockService (M10-d)', () => {
  let hits: Map<string, number>;
  let storage: { hit: jest.Mock; peek: jest.Mock; clear: jest.Mock };
  let service: AccountLockService;

  beforeEach(() => {
    hits = new Map();
    storage = {
      hit: jest.fn(async (key: string) => {
        hits.set(key, (hits.get(key) ?? 0) + 1);
        return hits.get(key)!;
      }),
      peek: jest.fn(async (key: string) => hits.get(key) ?? 0),
      clear: jest.fn(async (key: string) => {
        hits.delete(key);
      }),
    };
    jest.spyOn(env, 'getEnv').mockReturnValue({ AUTH_ACCOUNT_FAIL_LIMIT: 3, AUTH_ACCOUNT_FAIL_TTL: 900 } as ReturnType<typeof env.getEnv>);
    service = new AccountLockService(storage as unknown as PgThrottlerStorage);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('keyFor', () => {
    it('keys a resolved account by its id, whatever identifier was typed', () => {
      expect(service.keyFor('user', ID, 'a@b.co')).toBe(`acct:user:id:${ID}`);
      expect(service.keyFor('user', ID, '+254712345678')).toBe(`acct:user:id:${ID}`);
      expect(service.keyFor('platform', ID, 'ops@raseed.test')).toBe(`acct:platform:id:${ID}`);
    });

    it('keys an unresolved identifier by the sha256 hex of its trimmed, lowercased form, never the text', () => {
      const key = service.keyFor('user', null, '  Someone@Example.COM ');
      expect(key).toBe(`acct:user:h:${sha256('someone@example.com')}`);
      expect(key).not.toMatch(/example/i);
      expect(service.keyFor('platform', null, 'someone@example.com')).toBe(`acct:platform:h:${sha256('someone@example.com')}`);
    });
  });

  it('locks at the limit, not before, with the IP throttle body (429 RATE_LIMITED, no details)', async () => {
    const key = service.keyFor('user', ID, '');
    for (let i = 0; i < 3; i += 1) {
      await expect(service.assertNotLocked(key)).resolves.toBeUndefined();
      await service.recordFailure(key);
    }
    const error = await service.assertNotLocked(key).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainException);
    expect((error as DomainException).getStatus()).toBe(429);
    expect((error as DomainException).code).toBe(ERROR_CODES.RATE_LIMITED);
    expect((error as DomainException).details).toBeUndefined();
  });

  it('counts a failure in a window of AUTH_ACCOUNT_FAIL_TTL seconds, in milliseconds', async () => {
    await service.recordFailure('k');
    expect(storage.hit).toHaveBeenCalledWith('k', 900_000);
  });

  it('clear forgets the count', async () => {
    for (let i = 0; i < 3; i += 1) await service.recordFailure('k');
    await service.clear('k');
    await expect(service.assertNotLocked('k')).resolves.toBeUndefined();
    expect(storage.clear).toHaveBeenCalledWith('k');
  });
});
