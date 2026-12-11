import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { createHash } from 'node:crypto';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';
import { PgThrottlerStorage } from './pg-throttler.storage';

/** Which sign-in a count belongs to: a tenant user's or a platform admin's. */
export type AccountLockScope = 'user' | 'platform';

/**
 * The per-account failed-login limit (M10 gap 8, Ruling M10-d): AUTH_ACCOUNT_FAIL_LIMIT failures per
 * AUTH_ACCOUNT_FAIL_TTL seconds per identifier (defaults 10 per 900 s), on top of the per-IP throttle,
 * so a guesser spread over many addresses still meets a ceiling per account.
 *
 * Locked is answered as the IP throttle answers, 429 RATE_LIMITED with no details, for a known and an
 * unknown identifier alike, so the lock is not an account-existence oracle. A success clears the count;
 * so do a password reset and a password change (the way out of a lock an attacker keeps renewing).
 *
 * The counts live in `rate_limit_buckets` through the throttler's own store (PgThrottlerStorage, shared
 * by every instance). The window is fixed: it opens at the first failure and does not slide.
 *
 * KEYS NEVER HOLD THE TYPED IDENTIFIER (globals: no plaintext login identifier outside the users table).
 * See `keyFor`.
 *
 * Not atomic: `assertNotLocked` reads and `recordFailure` counts in separate statements, so parallel
 * guesses already in flight when the limit is reached can each finish one verify. The overshoot is
 * bounded by the concurrency of one attacker and the per-IP throttle.
 */
@Injectable()
export class AccountLockService {
  constructor(private readonly storage: PgThrottlerStorage) {}

  /**
   * The bucket key for one sign-in identifier. Resolved to an account: `acct:<scope>:id:<account id>`, so
   * one user signing in by email or by phone spends one budget, and so do a platform admin's password and
   * MFA guesses. Not resolved: `acct:<scope>:h:<sha256 hex of the trimmed, lowercased identifier>`.
   */
  keyFor(scope: AccountLockScope, resolvedId: string | null, identifier: string): string {
    if (resolvedId) return `acct:${scope}:id:${resolvedId}`;
    const digest = createHash('sha256').update(identifier.trim().toLowerCase(), 'utf8').digest('hex');
    return `acct:${scope}:h:${digest}`;
  }

  /** Throws 429 RATE_LIMITED when `key` has spent its failures in the current window. */
  async assertNotLocked(key: string): Promise<void> {
    if ((await this.storage.peek(key)) >= getEnv().AUTH_ACCOUNT_FAIL_LIMIT) {
      throw new DomainException(ERROR_CODES.RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  /** Counts one failure against `key`; the first failure opens a window of AUTH_ACCOUNT_FAIL_TTL seconds. */
  async recordFailure(key: string): Promise<void> {
    await this.storage.hit(key, getEnv().AUTH_ACCOUNT_FAIL_TTL * 1000);
  }

  /** Forgets `key`'s failures. */
  async clear(key: string): Promise<void> {
    await this.storage.clear(key);
  }
}
