import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { createHmac, hkdfSync } from 'node:crypto';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';
import { PgThrottlerStorage } from './pg-throttler.storage';

/** Which sign-in a count belongs to: a tenant user's or a platform admin's. */
export type AccountLockScope = 'user' | 'platform';

/** HKDF `info` for the key that hashes unresolved identifiers (Ruling R7). */
const HMAC_KEY_INFO = 'raseed-account-lock';

/**
 * The refusal `reserveAttempt` throws: the IP throttle's own answer (429 RATE_LIMITED, no details), so nothing in
 * the body tells a known identifier from an unknown one. `firstOfWindow` is for the caller only, never serialised:
 * true for exactly one refusal per window, the attempt that found the budget just spent (O2, D-109), so the
 * lockout email and the lock row happen once per window however many refusals follow or race.
 */
export class AccountLockedException extends DomainException {
  constructor(readonly firstOfWindow: boolean) {
    super(ERROR_CODES.RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** True for the one refusal of a window that tripped the lock (see AccountLockedException). */
export function isFirstLockout(error: unknown): boolean {
  return error instanceof AccountLockedException && error.firstOfWindow;
}

/**
 * The per-account failed-login limit (M10 gap 8, Ruling M10-d): AUTH_ACCOUNT_FAIL_LIMIT attempts per
 * AUTH_ACCOUNT_FAIL_TTL seconds per identifier (defaults 10 per 900 s), on top of the per-IP throttle,
 * so a guesser spread over many addresses still meets a ceiling per account.
 *
 * RESERVE, THEN VERIFY (Ruling R6). Every attempt spends one unit BEFORE the password (or, from Task 7,
 * the MFA code) is checked, in one atomic upsert in the shared store, and a success gives the budget
 * back with `clear`. So a burst of simultaneous guesses from many IPs cannot all pass a check that
 * looked before any of them had counted: at most AUTH_ACCOUNT_FAIL_LIMIT attempts per window reach the
 * verify, whatever the concurrency. Anything that is not a success stays counted, ACCOUNT_INACTIVE
 * included.
 *
 * Over the limit is answered as the IP throttle answers, 429 RATE_LIMITED with no details, for a known
 * and an unknown identifier alike, so the lock is not an account-existence oracle. A password reset and
 * a password change clear the count too (the way out of a lock an attacker keeps renewing). The window
 * is fixed: it opens at the first attempt and does not slide.
 *
 * KEYS NEVER HOLD THE TYPED IDENTIFIER (globals). See `keyFor`.
 */
@Injectable()
export class AccountLockService {
  /** The HMAC key, derived once per JWT_ACCESS_SECRET value. */
  private hmacKey?: { secret: string; key: Buffer };

  constructor(private readonly storage: PgThrottlerStorage) {}

  /**
   * The bucket key for one sign-in identifier. Resolved to an account: `acct:<scope>:id:<account id>`, so
   * one user signing in by email or by phone spends one budget, and so do a platform admin's password and
   * MFA guesses. Not resolved: `acct:<scope>:h:<HMAC-SHA256 hex of the trimmed, lowercased identifier>`.
   *
   * Keyed, not a plain sha256 (Ruling R7): emails and phones are a small enough space that a bare digest
   * reverses by dictionary. The HMAC key is HKDF-SHA256 of JWT_ACCESS_SECRET (salt empty, info
   * "raseed-account-lock", 32 bytes), so it is a server secret without a new variable.
   */
  keyFor(scope: AccountLockScope, resolvedId: string | null, identifier: string): string {
    if (resolvedId) return `acct:${scope}:id:${resolvedId}`;
    const digest = createHmac('sha256', this.identifierKey()).update(identifier.trim().toLowerCase(), 'utf8').digest('hex');
    return `acct:${scope}:h:${digest}`;
  }

  /**
   * Spends one attempt from `key`'s budget, atomically, and throws AccountLockedException (429 RATE_LIMITED)
   * when the budget was already spent. Call it BEFORE verifying; call `clear` on success. The first attempt
   * opens a window of AUTH_ACCOUNT_FAIL_TTL seconds.
   *
   * The count comes from the one atomic upsert, so exactly one caller per window sees LIMIT + 1: that refusal
   * is marked `firstOfWindow` (O2, D-109).
   */
  async reserveAttempt(key: string): Promise<void> {
    const env = getEnv();
    const attempts = await this.storage.hit(key, env.AUTH_ACCOUNT_FAIL_TTL * 1000);
    if (attempts > env.AUTH_ACCOUNT_FAIL_LIMIT) {
      throw new AccountLockedException(attempts === env.AUTH_ACCOUNT_FAIL_LIMIT + 1);
    }
  }

  /** Forgets `key`'s attempts: a success, a password reset or a password change. */
  async clear(key: string): Promise<void> {
    await this.storage.clear(key);
  }

  private identifierKey(): Buffer {
    const secret = getEnv().JWT_ACCESS_SECRET;
    if (this.hmacKey?.secret !== secret) {
      this.hmacKey = { secret, key: Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), HMAC_KEY_INFO, 32)) };
    }
    return this.hmacKey.key;
  }
}
