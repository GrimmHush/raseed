# Runbook: rehearse a release's migrations on a copy of production

Written in M18 (checklist 20, "Migration dry run on a production-size copy; duration and locks recorded"; audit-20
row 33 and task T4; owner answer O6: no staging, so a CI upgrade job and this rehearsal instead, D-165). The owner
runs it: it needs the newest offsite backup and the owner's `age` key. About an hour.

**When:** before any release that carries migrations onto real data, and always before the M14 to M18 release (20
migrations since M13, the M15 backfills among them). `docs/runbooks/release-qa.md` §A item 3 points here.

**What it gives:** each migration's duration on production's real data, the lock each one takes, and proof that the
whole set applies to that data. CI's `upgrade` job proves the same on a small fixture; this proves it at production's
size and shape.

**What it cannot give:** production's traffic. Nothing else writes to the copy, so a lock is never waited on here. A
migration's duration is the upper bound on how long its lock would block the requests that touch its table.

It never connects to production. Everything runs against a throwaway `postgres:16` container on `localhost`.

## 1. The backup

Fetch and decrypt the newest object, and check it, as in `docs/runbooks/restore.md` §B steps 1 to 3. The result is
`out/backups/<YYYY-MM-DDTHH>.dump`.

## 2. Restore it at production's schema

`scripts/offsite-drill.sh` restores a dump into a throwaway container and refuses unless the checkout's migrations
equal the dump's. So run it from a worktree of what production runs (`origin/release`). The release branch may predate
the drill script (it does for M13), so copy today's scripts into that worktree. They are untracked there and nothing is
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
case "$MIGRATION_DATABASE_URL" in *@localhost:*) ;; *) echo "refusing: not the local copy"; exit 1 ;; esac
pnpm install --frozen-lockfile
pnpm --filter @raseed/shared build
pnpm --filter @raseed/api db:generate
pnpm --filter @raseed/api build
pnpm --filter @raseed/api build:scripts          # after build, which empties dist/ (as the Dockerfile does)
date -u +%FT%TZ > out/rehearsal/started-at.txt
time (cd apps/api && npm run db:release) 2>&1 | tee out/rehearsal/db-release.log
```

`offsite-drill.env` exported `MIGRATION_DATABASE_URL` and the other URLs of the copy. They take precedence over any
`.env`, and the `case` line stops the run if they did not.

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

For each migration, read its `migration.sql` for the lock it takes: `ALTER TABLE`, `CREATE INDEX` without
`CONCURRENTLY`, `ADD CONSTRAINT` and an `UPDATE` backfill all hold their table for the whole statement (ACCESS
EXCLUSIVE, SHARE, or ROW EXCLUSIVE on the rows). Record, per migration: name, duration, the tables locked and the
strongest lock.

Then check the upgraded copy is sound: `docker exec "$DRILL_CONTAINER" psql -U postgres -d raseed -c "SELECT count(*)
FROM companies"` equals the drill's count, and `pnpm --filter @raseed/api exec prisma migrate status` (with the same
environment) reports the database up to date.

## 6. Decide and record

- **Every migration under about 5 seconds:** release in the usual quiet time (`release-qa.md` §A item 3).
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
| | | | | | | |
