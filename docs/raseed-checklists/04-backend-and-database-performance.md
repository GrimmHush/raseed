# 04 Backend and Database Performance

Spec targets: movement save under 500ms p95 online; item card for 10k movements under 2s.

## Database design
- [ ] Composite indexes match the real query patterns, starting with `(companyId, projectId, itemId, occurredAt)` on Movement
- [ ] Every foreign key indexed
- [ ] `companyId` leads composite indexes on tenant tables (matches RLS filtering)
- [ ] Partial indexes for hot filtered queries (e.g. `pricePending = true`, `status = 'DISPATCHED'`)
- [ ] Unique constraints enforce business rules (`(companyId, code)` on Item, `clientCommandId`, `voidsMovementId`)
- [ ] `ItemBalance` is the read model for current stock; reports do not sum the full ledger on every request
- [ ] Decimal precision and scale fixed per column (e.g. qty `Decimal(18,4)`, money `Decimal(18,2)` or integer minor units)

## Queries
- [ ] No N+1 queries (Prisma `include`/`select` reviewed; query logging in dev)
- [ ] `select` only needed columns on large tables
- [ ] Cursor pagination (by `occurredAt, createdAt, id`) for ledgers and audit logs; no deep `OFFSET`
- [ ] Running balance on item card computed with a window function or from checkpoints, not in JS over 10k rows
- [ ] Heavy reports run as SQL aggregates, not row-by-row in Node
- [ ] `EXPLAIN ANALYZE` reviewed for every report and list endpoint on realistic data volume
- [ ] Statement timeout set at the DB role level to stop runaway queries
- [ ] Slow query logging enabled (`log_min_duration_statement`) and reviewed

## Valuation replay
- [ ] Replay limited to one item/project from the affected `occurredAt` forward
- [ ] Replay runs inside a transaction with a lock on the item/project balance
- [ ] Replay time measured for 10k movements; moved to a background job if over 1s, with the valuation marked provisional meanwhile

## Connections and concurrency
- [ ] Connection pooling configured (Prisma pool size tuned to Railway Postgres limits; PgBouncer if needed)
- [ ] Transactions short; no network calls inside DB transactions
- [ ] Row locks (`SELECT ... FOR UPDATE`) only where needed (limits, balances) and acquired in a consistent order to avoid deadlocks
- [ ] Deadlock and serialization failures retried with backoff

## Background jobs
- [ ] Long work (exports, PDF generation, imports, replays, subscription clock) bounded by timeouts and safe to retry; move to a queue (pg-boss on Postgres, or BullMQ once Redis exists) when a second API instance or heavier load arrives
- [ ] Jobs idempotent and retryable; dead-letter handling and alerting
- [ ] Scheduled jobs (trial end, grace end, expiry alerts) run once per schedule even with multiple instances

## Caching
- [ ] Reference data (plans, catalog, project lists) cached with explicit invalidation
- [ ] HTTP caching headers on static assets; `no-store` on authenticated API responses
- [ ] No cross-tenant cache keys (every key includes `companyId`)

## Load and capacity
- [ ] Seed script generates a large tenant (50k movements, 2k items, 10 projects)
- [ ] Load test (k6 or Artillery) on movement save, sync endpoint, item card, and dashboard
- [ ] Capacity estimate: how many tenants the current Railway plan supports

## Verify before done
- [ ] p95 latency report for movement save and item card from the load test
- [ ] `EXPLAIN ANALYZE` output for top 10 queries attached
- [ ] Query log for a dashboard request showing no N+1
- [ ] Replay benchmark result attached
