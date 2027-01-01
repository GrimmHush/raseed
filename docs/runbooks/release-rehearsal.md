# Runbook: rehearse a release's migrations on a copy of production

Written in M18 (checklist 20, "Migration dry run on a production-size copy; duration and locks recorded"; audit-20
row 33 and task T4; owner answer O6: no staging, so a CI upgrade job and this rehearsal instead, D-165). The owner
runs it: it needs the newest offsite backup and the owner's `age` key. About an hour.

**When:** before any release that carries migrations onto real data, and always before the M14 to M18 release (20
migrations since M13, the M15 backfills among them). `docs/runbooks/release-qa.md` §A item 3 points here.

**What it gives:** each migration's duration on production's real data, the lock each one takes, and proof that the
whole set applies to that data. CI's `upgrade` job proves the same on a small fixture; this proves it at production's
size and shape.

**What it cannot give:** production's traffic. Nothing else uses the copy, so no lock is waited on here, and the
duration it measures is not an upper bound on what production will see:
- **Each `migration.sql` is one transaction,** so every lock a migration takes is held until that migration ends, not
  only for the statement that took it.
- **There is no `lock_timeout`.** On production, an `ALTER TABLE` asking for ACCESS EXCLUSIVE first waits behind
  every open transaction on that table (a long report, a slow sync batch), and every later query on the table queues
  behind it. So the time a table is blocked is **the wait in that queue plus the migration's duration**. Only the
  duration is measured here.
- Hence: release in a quiet window (`release-qa.md` §A item 3), when few transactions are open. A
  `SET lock_timeout` at the top of the long migrations (fail fast and retry, rather than queue) is an option for the
  owner to decide; nothing sets one today.

It never connects to production. Everything runs against a throwaway `postgres:16` container on `localhost`.

## 1. The backup

Fetch and decrypt the newest object, and check it, as in `docs/runbooks/restore.md` §B steps 1 to 3. The result is
`out/backups/<YYYY-MM-DDTHH>.dump`.

## 2. Restore it at production's schema

`scripts/offsite-drill.sh` restores a dump into a throwaway container and refuses unless the checkout's migrations
equal the dump's. So run it from a worktree of what production runs (`origin/release`). `scripts/restore.sh` and
`scripts/lib/` are tracked on release (M13) too, but `offsite-drill.sh` is newer (M16), and it relies on today's
versions of them; so copy all of today's into the worktree. They only overwrite or add files there, and nothing is
committed.

```bash
git fetch origin
git worktree add ../raseed-rehearsal origin/release
cp scripts/offsite-drill.sh scripts/restore.sh ../raseed-rehearsal/scripts/
cp scripts/lib/*.sh ../raseed-rehearsal/scripts/lib/
mkdir -p out/rehearsal
(cd ../raseed-rehearsal && pnpm install --frozen-lockfile \
  && bash scripts/offsite-drill.sh "$OLDPWD/out/backups/<YYYY-MM-DDTHH>.dump" --keep "$OLDPWD/out/rehearsal")
```

The drill must PASS: the restored copy then equals a fresh `migrate deploy` of the release's migrations. It leaves the
container running and writes `out/rehearsal/offsite-drill.env` with the container name and the copy's URLs. Write down
the drill's duration line as well; it is this quarter's restore drill too (`restore.md`, "Drill log").

## 3. Turn on statement and lock logging

```bash
set -a; . out/rehearsal/offsite-drill.env; set +a
docker exec "$DRILL_CONTAINER" psql -U postgres -d raseed -c "ALTER SYSTEM SET log_lock_waits = on" \
  -c "ALTER SYSTEM SET deadlock_timeout = '200ms'" -c "ALTER SYSTEM SET log_min_duration_statement = 0" \
  -c "SELECT pg_reload_conf()"
```

## 4. Run this branch's release step against the copy

From the main checkout, on the commit to be released. `db:release` is what Railway's pre-deploy runs: the migrations
in a UTC session (D-119), then the plan seed.

```bash
( set -e
  # The drill's own port, read from its superuser URL: both URLs must point at that container and nothing else.
  port=${SUPERUSER_URL##*@localhost:}; port=${port%%/*}
  case "$port" in ''|*[!0-9]*) echo "refusing: no drill port in offsite-drill.env"; false ;; esac
  case "$MIGRATION_DATABASE_URL" in "postgresql://raseed_owner:"*"@localhost:$port/raseed?"*) ;;
    *) echo "refusing: MIGRATION_DATABASE_URL is not the drill copy"; false ;; esac
  case "$DATABASE_URL" in "postgresql://raseed_app:"*"@localhost:$port/raseed?"*) ;;
    *) echo "refusing: DATABASE_URL is not the drill copy"; false ;; esac
  pnpm install --frozen-lockfile
  pnpm --filter @raseed/shared build
  pnpm --filter @raseed/api db:generate
  pnpm --filter @raseed/api build
  pnpm --filter @raseed/api build:scripts        # after build, which empties dist/ (as the Dockerfile does)
  date -u +%FT%TZ > out/rehearsal/started-at.txt
  time (cd apps/api && npm run db:release) 2>&1 | tee out/rehearsal/db-release.log
)
```

It runs as one subshell, so a refusal stops it without closing your terminal. `offsite-drill.env` exported
`MIGRATION_DATABASE_URL` and the other URLs of the copy; they take precedence over any `.env`, and the guard stops the
run unless both point at the drill's container and port.

## 5. Read the numbers

Each migration's duration, from Prisma's own record:

```bash
docker exec "$DRILL_CONTAINER" psql -U postgres -d raseed -c "
  SELECT migration_name, finished_at - started_at AS took
    FROM _prisma_migrations
   WHERE started_at >= '$(cat out/rehearsal/started-at.txt)'
   ORDER BY started_at"
```

The statements and any lock wait are in the container's log:
`docker logs "$DRILL_CONTAINER" 2>&1 | grep -E 'duration:|still waiting|acquired' > out/rehearsal/statements.log`.

For each migration, read its `migration.sql` for the locks it takes, all held until the migration's transaction
ends: `ALTER TABLE` and `ADD CONSTRAINT` take ACCESS EXCLUSIVE on the table (reads and writes wait); `CREATE INDEX`
without `CONCURRENTLY` takes SHARE (writes wait); an `UPDATE` backfill takes ROW EXCLUSIVE on the table plus a row
lock on every row it changes (writes to those rows wait). Record, per migration: name, duration, the tables locked and
the strongest lock.

Then check the upgraded copy is sound: `docker exec "$DRILL_CONTAINER" psql -U postgres -d raseed -c "SELECT count(*)
FROM companies"` equals the drill's count, and `pnpm --filter @raseed/api exec prisma migrate status` (with the same
environment) reports the database up to date.

## 6. Decide and record

- **Every migration under about 5 seconds:** release in the usual quiet window (`release-qa.md` §A item 3). The real
  block is longer by the queue wait (above), which a quiet window keeps short.
- **Any migration that holds a lock on `movements`, `audit_logs`, `subscriptions` or `users` for over 30 seconds:** pick
  a maintenance window and warn the customers 48 hours ahead (audit-20 owner question 5), or split the migration
  (`docs/OPERATIONS.md` §4, "Migrations on large tables").
- **A migration fails:** stop. Nothing has touched production. Fix forward in a pull request (never edit a shipped
  migration, D-141), and rehearse again.

Add a row to the log below, and paste the per-migration table into the release's close-out.

## 7. Clean up

```bash
docker rm -f "$DRILL_CONTAINER"
rm -r out/rehearsal
git worktree remove --force ../raseed-rehearsal
rm out/backups/<YYYY-MM-DDTHH>.dump        # the plaintext dump (restore.md §B step 8)
```

## Log

| Date | Backup object | Release rehearsed (from → to) | Total `db:release` time | Longest migration (time, lock) | Outcome | Who |
|---|---|---|---|---|---|---|
| 2026-12-18 | `daily/2026-12-18.dump.age` (written 06:34Z; 3 companies, 1983 movements, 769 audit rows) | M13 (`release-2026-12-13`) → master `e79a6f78` (M14 to M20): 20 migrations | 9.4 s wall (`db:release`, plan seed included); 0.48 s in migrations | `20261216120000_m17c_terms_refunds`, 84 ms (new tables; `CREATE INDEX` on `payments`, SHARE); every other migration 9 to 46 ms. No lock wait logged | PASS: "All migrations have been successfully applied", seed "3 plans and 3 price rows present", `prisma migrate status` up to date, companies 3 before and after. Read on the copy: `platform_audit_logs` 5 rows (no hand-built index needed), stale `cancelledAt` count 0. Decision: every migration far under 5 s, release in the usual quiet window | agent, owner's go |
| 2026-12-19 | Not an offsite object: a fresh `pg_dump --format=custom` of production taken through `railway ssh` at 13:44Z (464,563 bytes; 4 companies, 1,983 movements, 910 audit rows), which is also the release's pre-push dump. Production has no public database URL, so `scripts/backup.sh` could not be used as `docs/OPERATIONS.md` §2 describes | `release-2026-12-18` → master (M21 to M24): 4 migrations | 7.8 s wall (`db:release`, plan seed included); 0.09 s in migrations | `20261220100000_m24_fk_indexes`, 45 ms (27 `CREATE INDEX`, SHARE); `m24_ledger_checkpoints` 20 ms (a new table; `ALTER TABLE item_balances ADD COLUMN`, ACCESS EXCLUSIVE); `m23b_docno_search` 12 ms and `m24_explain_indexes` 10 ms (`CREATE INDEX`, SHARE). No lock wait logged; the slowest statement 38 ms | PASS: all four applied, 4 companies before and after, `prisma migrate status` up to date; the drill before it passed in 29 s (restore 9 s; schema equal to a `migrate deploy` reference of 50 migrations). All 297 balances start with a NULL `checkpointStamp`, so each ledger's first save replays it whole | Claude (agent), at the owner's request |
| 2026-12-20 | Not an offsite object: a fresh `pg_dump --format=custom` of production taken through `railway ssh` at about 09:15Z (485,983 bytes; 4 companies, 995 audit rows), which is also the release's pre-push dump (`out/backups/pre-release-2026-12-20-*.dump`) | `release-2026-12-19` → master (M25 and M26): 3 migrations | 8.9 s wall (`db:release`, plan seed included); 0.03 s in migrations | `20261221100000_m25_drop_docno_search_indexes`, 10 ms (two `DROP INDEX`, ACCESS EXCLUSIVE on each index's table); `m26_sync_outcomes` 9 ms and `m26_signup_source` 8 ms (`ALTER TABLE ... ADD COLUMN`, ACCESS EXCLUSIVE). No lock wait logged | PASS: all three applied, 4 companies before and after, `prisma migrate status` up to date; no `docNo_search` index left, the three new columns present, the 5 activity-week rows at 0 and 0; the drill before it passed in 39 s (restore 14 s; schema equal to a `migrate deploy` reference of 54 migrations) | Claude (agent), on the owner's word "release" |
| 2026-12-22 | None: **not run, by the owner's decision of 2026-12-22** ("we are not live yet"), with the pre-push `pg_dump` skipped too. The newest copy was the 00:30 UTC scheduled offsite backup | `release-2026-12-20` → master `2a4cbd25` (`release-2026-12-22`: M27, PR #59, the third audit): 1 migration; then → `28214d8f` (`release-2026-12-22.2`, the legal texts): none | not measured | `20261223100000_m27_notice_kinds` (DROP and ADD of `billing_notices_kind_check`, ACCESS EXCLUSIVE on a table of a few rows per company), not timed. CI's `upgrade` job ran it on release-shaped data | Not rehearsed. After the deploy: the api container served from about 05:14 UTC, `/api/health/ready` 200 throughout, no error-level log line | Claude (agent), on the owner's word "release" |
| 2026-12-23 | None: **not run** (no customers yet, the owner's decision of 2026-12-22). The newest copy was the 00:30 UTC scheduled offsite backup | `release-2026-12-22.4` → master `2cbc52ca` (`release-2026-12-23`: M31): 2 migrations; then → `0dba8da6` (`release-2026-12-23.2`): none | not measured | `20261224100000_m31_paddle_billing` (three new tables) and `20261224110000_m31_paddle_changes` (two nullable columns on one of them), not timed. CI's `upgrade` job ran both on release-shaped data | Not rehearsed. After the deploy: `/api/health/ready` 200 and the checkout page 200 | Claude (agent), on the owner's word |
| 2027-01-01 | None: **not run** (no customers yet, the owner's decision of 2026-12-22) | `release-2026-12-27.2` → master `ac94b0db` (`release-2027-01-01`: M37): 1 migration | not measured | `20270101120000_m37_auto_item_codes` (one `BOOLEAN NOT NULL DEFAULT false` column on `companies`), not timed. CI's `upgrade` job ran it on release-shaped data | Not rehearsed. During and after the deploy: `/api/health/ready` 200 throughout | Claude (agent), on the owner's word |
