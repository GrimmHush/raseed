import { Logger } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { PrismaService } from '../prisma/prisma.service';

/** What the guard reads back from `increment` (the package does not export the type from its root). */
type ThrottlerStorageRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

/** Roughly one increment in a hundred also deletes long-dead buckets. */
const defaultPurgeRoll = (): boolean => Math.random() < 0.01;

interface BucketRow {
  hits: number;
  time_to_expire: number;
  is_blocked: boolean;
  time_to_block_expire: number;
}

/**
 * The rate-limit store shared by every API instance (M10 gap 8, D-085, Ruling M10-e): one row per
 * bucket in `rate_limit_buckets`. It replaces @nestjs/throttler's in-memory Map, under which two
 * instances meant two independent buckets and an effective limit of N x instances (D-008's note).
 *
 * FIXED WINDOW. A bucket counts hits until `expires_at`, then the next hit opens a new window at 1.
 * Over the limit, the bucket is blocked until `blocked_until`; a blocked request is not counted, and
 * the first request after the block opens a fresh window (the default store's behaviour). Every
 * increment is ONE statement, an upsert, so concurrent requests on any instance cannot lose a hit.
 * Time is the database's `now()`, the one clock every instance shares.
 *
 * CROSS-TENANT CLIENT (Ruling M10-h). Requests reach this before any tenant is known, so it uses
 * `unsafeCrossTenantAuth` (raseed_auth), which holds SELECT, INSERT, UPDATE and DELETE on this table
 * and nothing else new. This file is the second ESLint-allowed consumer of that client (after
 * src/auth/auth.service.ts); its call sites are marked "rate-limit call N of 4". The table holds
 * hashed keys and counters only, no tenant data.
 *
 * Constructed once, in AuthModule's ThrottlerModule factory, and exported from AuthModule under this
 * class as a token, so the throttler and the per-account limit (Task 4) share the one instance.
 */
export class PgThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(PgThrottlerStorage.name);

  /** `shouldPurge` decides, per increment, whether to purge too. Tests fix it. */
  constructor(
    private readonly prisma: PrismaService,
    private readonly shouldPurge: () => boolean = defaultPurgeRoll,
  ) {}

  /**
   * The throttler's hook (@nestjs/throttler 6.4). `ttl` and `blockDuration` are milliseconds; the
   * returned times are whole seconds, as the guard writes them into headers.
   */
  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    _throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const row = await this.upsert(key, ttl, limit, blockDuration);
    return {
      totalHits: row.hits,
      timeToExpire: row.time_to_expire,
      isBlocked: row.is_blocked,
      timeToBlockExpire: row.time_to_block_expire,
    };
  }

  /** Counts one hit in `key`'s window and returns the hits in it. Never blocks. */
  async hit(key: string, ttlMs: number): Promise<number> {
    return (await this.upsert(key, ttlMs, null, 0)).hits;
  }

  /** The hits in `key`'s current window, without counting one: 0 for a missing or expired bucket. */
  async peek(key: string): Promise<number> {
    // rate-limit call 1 of 4: read one bucket by key.
    const rows = await this.prisma.unsafeCrossTenantAuth.$queryRaw<{ hits: number }[]>`
      SELECT hits FROM rate_limit_buckets WHERE key = ${key} AND expires_at > now()`;
    return rows[0]?.hits ?? 0;
  }

  /** Forgets `key`'s bucket. */
  async clear(key: string): Promise<void> {
    // rate-limit call 2 of 4: delete one bucket by key.
    await this.prisma.unsafeCrossTenantAuth.$executeRaw`DELETE FROM rate_limit_buckets WHERE key = ${key}`;
  }

  /**
   * One atomic statement. In `DO UPDATE`, every bare column reads the row BEFORE the update, so each
   * SET recomputes the same two conditions: `live_block` (a block still running) and `fresh` (the
   * window or a finished block has ended, so this hit opens a new window). `limit` NULL never blocks.
   */
  private async upsert(key: string, ttlMs: number, limit: number | null, blockMs: number): Promise<BucketRow> {
    const ttl = `${Math.max(0, Math.round(ttlMs))} milliseconds`;
    const block = `${Math.max(0, Math.round(blockMs))} milliseconds`;
    // rate-limit call 3 of 4: count one hit (INSERT ... ON CONFLICT DO UPDATE).
    const rows = await this.prisma.unsafeCrossTenantAuth.$queryRaw<BucketRow[]>`
      INSERT INTO rate_limit_buckets AS b (key, hits, expires_at, blocked_until)
      VALUES (
        ${key}, 1, now() + ${ttl}::interval,
        CASE WHEN ${limit}::int < 1 THEN now() + ${block}::interval END
      )
      ON CONFLICT (key) DO UPDATE SET
        hits = CASE
          WHEN b.blocked_until > now() THEN b.hits
          WHEN b.blocked_until IS NOT NULL OR b.expires_at <= now() THEN 1
          ELSE b.hits + 1
        END,
        expires_at = CASE
          WHEN b.blocked_until > now() THEN b.expires_at
          WHEN b.blocked_until IS NOT NULL OR b.expires_at <= now() THEN now() + ${ttl}::interval
          ELSE b.expires_at
        END,
        blocked_until = CASE
          WHEN b.blocked_until > now() THEN b.blocked_until
          WHEN (CASE WHEN b.blocked_until IS NOT NULL OR b.expires_at <= now() THEN 1 ELSE b.hits + 1 END)
               > ${limit}::int THEN now() + ${block}::interval
          ELSE NULL
        END
      RETURNING
        hits,
        ceil(extract(epoch FROM (expires_at - now())))::int AS time_to_expire,
        coalesce(blocked_until > now(), false) AS is_blocked,
        greatest(0, ceil(extract(epoch FROM (coalesce(blocked_until, now()) - now()))))::int AS time_to_block_expire`;
    const row = rows[0];
    if (!row) throw new Error('rate-limit upsert returned no row');
    if (this.shouldPurge()) await this.purge();
    return row;
  }

  /**
   * Deletes buckets whose window ended over an hour ago and that hold no running block. Best effort:
   * a failure is logged and the request goes on, since a missed purge costs only a few rows.
   */
  private async purge(): Promise<void> {
    try {
      // rate-limit call 4 of 4: purge dead buckets.
      await this.prisma.unsafeCrossTenantAuth.$executeRaw`
        DELETE FROM rate_limit_buckets
        WHERE expires_at < now() - interval '1 hour'
          AND (blocked_until IS NULL OR blocked_until <= now())`;
    } catch (error) {
      this.logger.warn(`rate-limit purge failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
