import { createHash } from 'node:crypto';

/**
 * M10 gap 10 (Ruling M10-f): is this password in a known breach? Asked when a password is chosen (signup,
 * change, reset, platform-admin creation), never at login. Fail-open: an unreachable service must not stop
 * anyone from setting a password.
 */
export interface BreachedPasswordChecker {
  isBreached(password: string): Promise<boolean>;
}

/** Never checks. The default outside production, and what `BREACHED_PASSWORD_CHECK=off` selects. */
export class OffChecker implements BreachedPasswordChecker {
  async isBreached(): Promise<boolean> {
    return false;
  }
}

const RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const DEFAULT_TIMEOUT_MS = 3000;
const UNAVAILABLE = 'breached-password check unavailable';

/** The HTTP function the checker calls: global `fetch` by default, injected in tests. */
export type HibpFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The slice of a logger the checker uses (Nest's Logger and a test double both fit). */
export interface HibpLogger {
  warn(message: object): void;
}

/**
 * Have I Been Pwned's range API (k-anonymity): only the first 5 hex characters of the password's SHA-1 leave
 * this process; the 35-character suffixes that come back are compared here. `Add-Padding` makes every answer
 * a similar size; padding rows carry a count of 0 and are ignored.
 *
 * Any failure (timeout, transport error, non-200, a body that is not `SUFFIX:COUNT` lines, or has none) answers false and
 * logs one warn line holding only the reason: never the password, the hash or the prefix.
 */
export class HibpChecker implements BreachedPasswordChecker {
  readonly timeoutMs: number;
  private readonly fetchFn: HibpFetch;
  private readonly logger: HibpLogger;

  constructor(opts: { fetch?: HibpFetch; timeoutMs?: number; logger: HibpLogger }) {
    // Resolved per call, so a test that replaces global fetch after the app is built is still seen.
    this.fetchFn = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.logger = opts.logger;
  }

  async isBreached(password: string): Promise<boolean> {
    const digest = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
    const prefix = digest.slice(0, 5);
    const suffix = digest.slice(5);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let body: string;
    try {
      const res = await this.fetchFn(`${RANGE_URL}${prefix}`, {
        method: 'GET',
        headers: { 'Add-Padding': 'true', 'User-Agent': 'raseed-api' },
        signal: controller.signal,
      });
      if (res.status !== 200) return this.unavailable(`http ${res.status}`);
      body = await res.text();
    } catch (error) {
      return this.unavailable(controller.signal.aborted ? `timeout after ${this.timeoutMs} ms` : `transport ${error instanceof Error ? error.name : 'error'}`);
    } finally {
      clearTimeout(timer);
    }

    let found = false;
    let rows = 0;
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === '') continue;
      const m = /^([0-9A-F]{35}):(\d+)$/i.exec(line);
      if (!m) return this.unavailable('unparsable body');
      rows += 1;
      if (m[1]!.toUpperCase() === suffix && Number(m[2]) >= 1) found = true;
    }
    // Final review M4: a real range answer always lists suffixes (padding included), so an empty one is not an answer.
    if (rows === 0) return this.unavailable('unparsable body');
    return found;
  }

  private unavailable(reason: string): false {
    this.logger.warn({ msg: UNAVAILABLE, reason });
    return false;
  }
}

/** `hibp` or `off`, as `BREACHED_PASSWORD_CHECK` resolves them (config/env.ts). */
export function createBreachedPasswordChecker(mode: 'hibp' | 'off', logger: HibpLogger): BreachedPasswordChecker {
  return mode === 'hibp' ? new HibpChecker({ logger }) : new OffChecker();
}
