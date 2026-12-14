import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import * as env from '../config/env';
import { AccountLockedException, AccountLockService, isFirstLockout } from './account-lock.service';
import type { PgThrottlerStorage } from './pg-throttler.storage';

const ID = '6f1c2d3e-4b5a-4c6d-8e7f-0123456789ab';
const SECRET = 'unit-test-access-secret-0123456789abcdef';
/** Ruling R7, written out independently: HKDF-SHA256(JWT_ACCESS_SECRET, salt empty, info, 32 bytes), then HMAC-SHA256. */
const hmacHex = (secret: string, v: string) =>
  createHmac('sha256', Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'raseed-account-lock', 32))).update(v, 'utf8').digest('hex');

describe('AccountLockService (M10-d, R6, R7)', () => {
  let hits: Map<string, number>;
  let storage: { hit: jest.Mock; peek: jest.Mock; clear: jest.Mock };
  let service: AccountLockService;
  let secret: string;

  beforeEach(() => {
    hits = new Map();
    secret = SECRET;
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
    jest
      .spyOn(env, 'getEnv')
      .mockImplementation(() => ({ AUTH_ACCOUNT_FAIL_LIMIT: 3, AUTH_ACCOUNT_FAIL_TTL: 900, JWT_ACCESS_SECRET: secret }) as ReturnType<typeof env.getEnv>);
    service = new AccountLockService(storage as unknown as PgThrottlerStorage);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('keyFor', () => {
    it('keys a resolved account by its id, whatever identifier was typed', () => {
      expect(service.keyFor('user', ID, 'a@b.co')).toBe(`acct:user:id:${ID}`);
      expect(service.keyFor('user', ID, '+254712345678')).toBe(`acct:user:id:${ID}`);
      expect(service.keyFor('platform', ID, 'ops@raseed.test')).toBe(`acct:platform:id:${ID}`);
    });

    it('keys an unresolved identifier by a keyed HMAC of its trimmed, lowercased form, never the text or a bare sha256', () => {
      const key = service.keyFor('user', null, '  Someone@Example.COM ');
      expect(key).toBe(`acct:user:h:${hmacHex(SECRET, 'someone@example.com')}`);
      expect(key).not.toMatch(/example/i);
      expect(key).not.toContain(createHash('sha256').update('someone@example.com').digest('hex'));
      expect(service.keyFor('platform', null, 'someone@example.com')).toBe(`acct:platform:h:${hmacHex(SECRET, 'someone@example.com')}`);
    });

    it('derives the HMAC key from JWT_ACCESS_SECRET: another secret, another key', () => {
      const before = service.keyFor('user', null, 'someone@example.com');
      secret = 'another-unit-test-secret-0123456789abcdef';
      expect(service.keyFor('user', null, 'someone@example.com')).not.toBe(before);
    });
  });

  it('lets the limit of attempts through and refuses the next with the IP throttle body (429 RATE_LIMITED, no details)', async () => {
    const key = service.keyFor('user', ID, '');
    for (let i = 0; i < 3; i += 1) await expect(service.reserveAttempt(key)).resolves.toBeUndefined();
    const error = await service.reserveAttempt(key).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainException);
    expect((error as DomainException).getStatus()).toBe(429);
    expect((error as DomainException).code).toBe(ERROR_CODES.RATE_LIMITED);
    expect((error as DomainException).details).toBeUndefined();
  });

  it('marks only the first refusal of a window as the lockout (O2: one email, one lock row per window)', async () => {
    const key = service.keyFor('user', ID, '');
    for (let i = 0; i < 3; i += 1) await service.reserveAttempt(key);
    const first = await service.reserveAttempt(key).catch((e: unknown) => e);
    const second = await service.reserveAttempt(key).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(AccountLockedException);
    expect((first as AccountLockedException).firstOfWindow).toBe(true);
    expect(second).toBeInstanceOf(AccountLockedException);
    expect((second as AccountLockedException).firstOfWindow).toBe(false);
    // The flag never reaches the body: the same 429 RATE_LIMITED, no details, for both.
    expect((first as AccountLockedException).getResponse()).toEqual((second as AccountLockedException).getResponse());
    expect(isFirstLockout(first)).toBe(true);
    expect(isFirstLockout(second)).toBe(false);
    expect(isFirstLockout(new Error('x'))).toBe(false);
  });

  it('reserves with one atomic hit in a window of AUTH_ACCOUNT_FAIL_TTL seconds, in milliseconds, and never peeks', async () => {
    await service.reserveAttempt('k');
    expect(storage.hit).toHaveBeenCalledWith('k', 900_000);
    expect(storage.peek).not.toHaveBeenCalled();
  });

  it('clear gives the budget back', async () => {
    for (let i = 0; i < 3; i += 1) await service.reserveAttempt('k');
    await service.clear('k');
    await expect(service.reserveAttempt('k')).resolves.toBeUndefined();
    expect(storage.clear).toHaveBeenCalledWith('k');
  });
});
