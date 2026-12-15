# Runbook: restore the database

Owner: whoever is on call. Read `docs/OPERATIONS.md` section 2 for how backups are made. Related:
`docs/runbooks/rollback.md` (a bad deploy), `docs/runbooks/region-outage.md` (Railway is gone).

**Targets (owner, 2026-12-11, D-084):** RPO 6 hours (the offsite backup runs every 6 hours; Railway volume
backups are not available on this workspace's plan), RTO 4 hours. They are measured against the drill log at
the bottom of this file. Change them in `docs/DECISIONS.md` D-084 when the owner decides.

**The rules, always:**
- Restore into a NEW, EMPTY database. Never over a live one. The old one stays as the fallback.
- A dump holds every tenant's data and is encrypted offsite. Never email, commit or paste one.
- `out/` is git-ignored. Work under `out/` on the workstation.
- Docker must be running (the scripts use the `postgres:16` image so the client matches the server).
- **After any restore (A or B), re-apply the deletion register.** A backup taken before a tenant deletion brings the
  company back, and the platform audit log with it. Immediately after the API is redeployed on the restored database
  (the CLI runs in the api container), re-apply every deletion in the owner's register made after the backup's time:
  `node dist/scripts/tenant-delete.js <companyId> --execute --reapply-register <deletedAt>` per line, which skips the
  retention, export and billing checks (`docs/runbooks/tenant-deletion.md`, "Re-applying after a restore").

## 1. Which restore do I need?

| Situation | Use |
|---|---|
| A bad deploy or a deleted table, Railway and its volume are fine | B. Offsite backup (A, the Railway volume backup, is not available on the current plan) |
| The Postgres volume or the project is lost, or you want a copy to inspect | B. Offsite backup |
| One customer needs their data back, everyone else must stay untouched | C. Single tenant (extract, diff, then a supervised manual merge; there is no merge tool) |

## A. Railway volume backup (NOT available on the current plan: go to B)

Railway volume backup schedules need a Pro workspace and this project is not on one (checked 2026-12-11, D-084), so
the Backups tab has nothing to restore. These steps apply only if the workspace moves to Pro and schedules are enabled.

1. Postgres service, **Backups**, pick the backup, **Restore**. This overwrites the live volume, so stop
   the `api` service first (scale to zero, or remove its deployment). Anything written after the backup
   is lost.
2. Start `api` again, check `curl -s https://raseedstock.com/api/health/ready` returns
   `{"status":"ok","db":"up"}`, sign in, and look at the numbers you expect.
3. If the Backups tab shows nothing, the volume backups were never enabled. Go to B.

## B. Offsite backup (encrypted, another provider)

Objects are `daily/YYYY-MM-DDTHH.dump.age` (UTC date and hour of the run: one object per 6-hourly run, M16-l) and
`monthly/YYYY-MM.dump.age` (the last run of the 1st) in the bucket (D-082). Objects written before M16 have no hour
(`daily/YYYY-MM-DD.dump.age`, one a day); they expire under the same 35-day rule and restore the same way. They are
`pg_dump --format=custom` output encrypted with `age` to the owner's public key. Decrypting needs the
private key: `out/backup/age-key.txt` on the owner's workstation, plus the owner's offline copy (the owner has no
password manager, `docs/AGENT-HANDOVER.md` section 1). **Without that key no offsite backup can be read.**

1. List and fetch (rclone is installed on the workstation, or run it from the ops image, see below).
   Set the remote through the environment so nothing is written to disk; the values are the bucket's
   S3 endpoint and key from `out/cloudflare/api.txt` (line 1 key id, 2 secret, 3 endpoint):

   ```bash
   export RCLONE_CONFIG="" RCLONE_CONFIG_OFFSITE_TYPE=s3 RCLONE_CONFIG_OFFSITE_PROVIDER=Cloudflare \
          RCLONE_CONFIG_OFFSITE_ENDPOINT=<S3 endpoint> \
          RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID=<key id> RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY=<secret>
   rclone lsl offsite:<bucket>/<prefix>/daily/          # the newest object is the one you want, or the last
                                                        # one before the mistake (names sort by date and hour)
   mkdir -p out/backups
   rclone copyto offsite:<bucket>/<prefix>/daily/<YYYY-MM-DDTHH>.dump.age out/backups/<YYYY-MM-DDTHH>.dump.age
   ```

   (`<prefix>` is the path part of `BACKUP_BUCKET_PATH`. Without rclone on the workstation, run the
   same commands inside the ops image:
   `docker build -f docker/ops/Dockerfile -t raseed-ops .` then
   `docker run --rm -it --entrypoint sh -v "$PWD/out:/out" -e RCLONE_CONFIG_OFFSITE_TYPE=s3 ... raseed-ops`.)
2. Decrypt with the private key. Put the key file in `out/` only for this step and delete it afterwards:

   ```bash
   age -d -i out/age-key.txt -o out/backups/<YYYY-MM-DDTHH>.dump out/backups/<YYYY-MM-DDTHH>.dump.age
   rm out/age-key.txt
   ```

   `age` reads the identity file; on Windows use the `age` release binary or the ops image. A wrong key
   fails with "no identity matched any of the file's recipients".
3. Check the file is a Postgres dump before restoring: it starts with `PGDMP`
   (`head -c 5 out/backups/<YYYY-MM-DDTHH>.dump`).
4. Create an EMPTY database on the target server (a new Railway Postgres service, or
   `CREATE DATABASE raseed_restored` on an existing one) and note its superuser URL.
5. Roles are per server. `restore.sh` runs `docker/provision-roles.sql` itself when any of the four app
   roles is missing, and then needs four passwords from the environment. It always makes sure
   `raseed_backup` exists too, and grants it SELECT on everything it restored (D-082); `BACKUP_PASSWORD`
   is optional, and without it a NEW role gets a throwaway password nobody knows (step 7 replaces it).

   ```bash
   export OWNER_PASSWORD=$(openssl rand -hex 24) APP_PASSWORD=$(openssl rand -hex 24) \
          AUTH_PASSWORD=$(openssl rand -hex 24) PLATFORM_PASSWORD=$(openssl rand -hex 24)
   # export BACKUP_PASSWORD=$(openssl rand -hex 24)    # optional
   ```
6. Restore. It refuses a database that already has tables, runs `pg_restore --exit-on-error`, then prints
   `count(*)` for `companies`, `movements` and `audit_logs`:

   ```bash
   bash scripts/restore.sh "<superuser URL of the empty database>" out/backups/<YYYY-MM-DDTHH>.dump
   ```

   Compare the counts with what you expect. `restore.sh` re-runs `docker/provision-backup-role.sql` after
   `pg_restore`, so `raseed_backup` can read every restored table even from a dump taken before that role
   existed; nothing to do by hand.
7. Point the API at the restored database: update the four URLs (`DATABASE_URL`, `AUTH_DATABASE_URL`,
   `PLATFORM_DATABASE_URL`, `MIGRATION_DATABASE_URL`) to the new database and, on a new server, to the new
   role passwords from step 5. Redeploy `api`, then check `/api/health/ready` and sign in.

   **Then the backup job.** If the restored database replaces production, the scheduled backup must follow
   it, or it keeps dumping the old one (or fails):
   - On a NEW server without `BACKUP_PASSWORD` in step 5, `raseed_backup` has a throwaway password. Set
     a real one with `ALTER ROLE` from the `postgres:16` image (the workstation is Windows; do not use a
     host psql), exactly as in `docs/runbooks/monitoring.md`, "Backup service", **Rotation**: generate
     `BACKUP_PW` first, pipe `ALTER ROLE raseed_backup WITH PASSWORD :'backup_password';` into
     `docker run --rm -i -e PGPASSWORD -e BACKUP_PW postgres:16 sh -c 'psql "<superuser conninfo of the
     new server>" -v ON_ERROR_STOP=1 -v backup_password="$BACKUP_PW" -f -'`.
   - Update `BACKUP_DATABASE_URL` on the `backup` cron service to
     `postgresql://raseed_backup:<BACKUP_PW>@<new private host>:5432/<database>` (on the same server
     with a new database name, change only the database name; the role and its password are unchanged).
   - Run the `backup` service once and wait for its heartbeat, as monitoring.md describes.
8. Delete the plaintext dump: `rm out/backups/<YYYY-MM-DDTHH>.dump`.
9. Write a line in the drill log below, even for a real restore.

## C. Single tenant: extract, diff, then a supervised manual merge

**Built:** extraction to CSV from a side database (`scripts/extract-tenant.sh`). **Not built:** any tool that merges
data back into production, or that diffs a side database against production (Ruling M16-n: deferred until a real
request needs it). The merge is a manual job: the owner approves it in writing, it is rehearsed first, and a second
person reads the SQL before it runs. Do not improvise it.

**What can be put back.** Only rows that are MISSING from production.

| Case | Typical cause | What to do |
|---|---|---|
| (a) Rows missing | an app hard delete (plan lines, project list entries, project item settings, an import undo of items, categories or assets), or operator SQL | The merge below. Ids are uuids, so re-inserting a row with its old id cannot collide with a newer row on its key. The per-company uniques can (`items (companyId, code)`, category names, `field_definitions (companyId, entity, key)`): the insert then fails and you rename or skip that row. |
| (b) Rows changed | last-write-wins edits (items, users, assets), voids | NOT a merge. An old value over a newer one is a business decision per row; fix it in the app. For the ledger it is impossible by design: an un-void is refused for every role (D-120), and a quantity rewrite is refused by the grants. Enter new movements through the app (`docs/runbooks/mass-void.md`). |
| (c) The whole company gone | only operator SQL, or `tenant:delete` (`docs/runbooks/tenant-deletion.md`) | Offer a restore only after the deletion rules allow it. Simplest technically (nothing live to conflict with), but check `users.email` and `users.phone`, which are unique across ALL companies (the owner may have signed up again), and invoice numbers. |

Billing is never merged from a backup unless the company is wholly gone: `invoices`, `payments`, `payment_attempts`,
`payment_attempt_outcomes`, `billing_notices` and `companies."nextInvoiceNumber"` come from Paystack's records.
Also leave out `user_mfa` and the token tables (users re-enrol; password resets are re-requested) and `item_balances`
(recomputed, never copied). Movement valuation columns (`unitCost`, `totalValue`, `sourceUnitCost`) come across but are
recomputed afterwards.

### C1. Extract (read-only)

1. Do B steps 1 to 6 into a SIDE database (never production). Use a new Postgres service or a scratch
   database; never the production host.
2. **Bring the side database to production's schema.** A dump from before a release has the older schema, and the
   columns would not line up. Run `prisma migrate deploy` (`db:release`) against the side database at production's
   current release sha before anything else.
3. Extract the company (UUID from the platform console, or `SELECT id, name FROM companies` on the side
   database):

   ```bash
   export PROTECTED_DB_HOST=<production Postgres host>     # the script refuses a URL on this host
   bash scripts/extract-tenant.sh "<superuser URL of the SIDE database>" <companyId> out/extract-<name>
   ```

   It writes `companies.csv` and one CSV per table that has a `"companyId"` column, from a read-only
   session. `users.csv`, `password_reset_tokens.csv`, `email_verification_tokens.csv` and `user_mfa.csv` hold hashes
   and encrypted secrets: delete them before sharing the folder with anyone.
4. To give the customer their data, the CSVs (items, movements, invoices, and so on) are the deliverable. Do NOT merge
   from the CSVs: JSON, decimal, enum and NULL values do not round-trip through CSV safely.

### C2. Diff (by hand)

There is no diff tool. For each table the customer says lost rows, find the ids that exist in the side database and not
in production. Run the same count and id query on both and compare (read-only: the side database as superuser, production
as `raseed_backup`, which reads every table past RLS):

```sql
SELECT id FROM plan_lines WHERE "companyId" = '<companyId>' ORDER BY id;   -- names of columns: schema.prisma, @map
```

Write the missing ids and what depends on them (a missing item's movements, a missing project's lines) into the plan the
owner approves. If a missing row is a `movements` row, stop and read C4 first.

### C3. Merge (rehearsed first, then production)

1. **Rehearse.** Restore production's newest dump into a second side database (B steps 1 to 6) as the stand-in
   "production", run C3 steps 2 to 8 against it, then C4. The rehearsal must include a company that has an edit
   request (step 6 is the part most likely to fail), a request that is PENDING in the dump but already approved in
   the target, and a row the customer deleted on purpose and is NOT in the plan (it must stay deleted). Only when the counts and the reconciliation are right, run it on
   production.
2. **A scratch schema, made by a superuser.** `raseed_owner` has only CONNECT on the database and cannot create a
   schema, so a superuser creates it for the owner (and drops it at the end). Never stage in `public`: the owner's
   default privileges would give `raseed_app` DML on the staging tables.

   ```sql
   -- as the superuser of the target database
   CREATE SCHEMA merge_<ticket> AUTHORIZATION raseed_owner;
   ```

   Everything below is `raseed_owner`, on the target. Create an empty copy of each table you are merging (the list in
   step 3; leave out the tables the customer did not lose), in the scratch schema:

   ```sql
   CREATE TABLE merge_<ticket>.plan_lines (LIKE public.plan_lines);   -- one per table
   ```
3. **Stream the rows, database to database** (psql from the `postgres:16` image, `scripts/lib/pg-docker.sh`). The
   source is the side database as its superuser; it reads past RLS, so the `WHERE` is the only filter. Both databases
   are at the same schema (C1 step 2), so the column order matches:

   ```bash
   for t in projects users import_jobs categories items field_definitions project_list_entries plan_lines \
            project_item_settings assets asset_assignments transfers transfer_lines edit_requests movements \
            sync_commands audit_logs; do
     psql "<SIDE superuser URL>" -c "\copy (SELECT * FROM $t WHERE \"companyId\" = '<companyId>') TO STDOUT" \
       | psql "<target raseed_owner URL>" -c "\copy merge_<ticket>.$t FROM STDIN"
   done
   # case (c) only, the company itself and its subscription:
   psql "<SIDE superuser URL>" -c "\copy (SELECT * FROM companies WHERE id = '<companyId>') TO STDOUT" \
     | psql "<target raseed_owner URL>" -c "\copy merge_<ticket>.companies FROM STDIN"
   psql "<SIDE superuser URL>" -c "\copy (SELECT * FROM subscriptions WHERE \"companyId\" = '<companyId>') TO STDOUT" \
     | psql "<target raseed_owner URL>" -c "\copy merge_<ticket>.subscriptions FROM STDIN"
   ```
4. **Keep only the approved rows.** Step 3 streamed every row of the company, including rows the customer deleted on
   purpose after the backup (plan lines, list entries and item settings are hard-deleted by the app). Only the ids in the
   owner-approved plan (C2) may go back. Load the plan as a table, then filter every staged table against it; a table
   with no approved ids is emptied. The plan has one line per row: the table, its id, and for `project_item_settings`
   the item id as `key2` (its key is the pair `("projectId","itemId")`, `key1` = the project id); for `sync_commands`
   `key1` is the command id.

   ```sql
   CREATE TABLE merge_<ticket>.plan (tbl text NOT NULL, key1 text NOT NULL, key2 text);
   INSERT INTO merge_<ticket>.plan (tbl, key1, key2) VALUES ('plan_lines', '<approved id>', NULL);   -- one per approved row
   DO $filter$
   DECLARE t text;
   BEGIN
     FOREACH t IN ARRAY ARRAY['companies','subscriptions','projects','users','import_jobs','categories','items',
       'field_definitions','project_list_entries','plan_lines','assets','asset_assignments','transfers','transfer_lines',
       'edit_requests','movements','audit_logs'] LOOP
       EXECUTE format('DELETE FROM merge_<ticket>.%I WHERE id::text NOT IN (SELECT key1 FROM merge_<ticket>.plan WHERE tbl = %L)', t, t);
     END LOOP;
     DELETE FROM merge_<ticket>.sync_commands WHERE id NOT IN (SELECT key1 FROM merge_<ticket>.plan WHERE tbl = 'sync_commands');
     DELETE FROM merge_<ticket>.project_item_settings s WHERE NOT EXISTS (
       SELECT 1 FROM merge_<ticket>.plan p WHERE p.tbl = 'project_item_settings'
          AND p.key1 = s."projectId"::text AND p.key2 = s."itemId"::text);
   END $filter$;
   ```

   A parent that is already live in the target need not be in the plan, but a child whose parent is neither live nor in
   the plan fails its foreign key and aborts the transaction in step 6: add the parent to the plan.
5. **Break the edit_requests and movements cycle in the staged copy.** An edit request points at movements (its
   target, void and replacement), and those movements point back at it. Keep the target, blank the two rows that are
   written at approval, and keep the links aside:

   ```sql
   CREATE TABLE merge_<ticket>.edit_request_links AS
     SELECT id, "voidMovementId", "replacementMovementId" FROM merge_<ticket>.edit_requests;
   UPDATE merge_<ticket>.edit_requests SET "voidMovementId" = NULL, "replacementMovementId" = NULL;
   CREATE TABLE merge_<ticket>.inserted_requests (id uuid PRIMARY KEY);   -- filled by the merge: only these get back-linked
   ```

   Do not blank `"movementId"`: the CHECK `edit_requests_issue_without_movement` requires it to be NULL only for an
   ISSUE request.
6. **One transaction, as `raseed_owner`, with the company set.** FORCE row level security binds the owner too, so any
   row of another company is refused: that is the guard. Never use a superuser for this step and never
   `session_replication_role = replica` (it would skip the triggers). Parents go first. The conflict target is the
   table's own key, so a collision on any OTHER unique (an item code, a user's email) aborts the whole transaction,
   which is what you want: nothing half-merged. Keys: `id` everywhere except `project_item_settings`
   (`("projectId", "itemId")`) and `sync_commands` (`("companyId", id)`).

   ```sql
   BEGIN;
   SET LOCAL app.current_company_id = '<companyId>';
   -- case (c) only: INSERT INTO companies SELECT * FROM merge_<ticket>.companies ON CONFLICT (id) DO NOTHING;
   --                INSERT INTO subscriptions SELECT * FROM merge_<ticket>.subscriptions ON CONFLICT (id) DO NOTHING;
   INSERT INTO projects SELECT * FROM merge_<ticket>.projects ON CONFLICT (id) DO NOTHING;
   INSERT INTO users SELECT * FROM merge_<ticket>.users ON CONFLICT (id) DO NOTHING;            -- homeProjectId needs projects
   INSERT INTO import_jobs SELECT * FROM merge_<ticket>.import_jobs ON CONFLICT (id) DO NOTHING; -- items, categories, plan_lines, assets, movements point at it
   INSERT INTO categories SELECT * FROM merge_<ticket>.categories ON CONFLICT (id) DO NOTHING;
   INSERT INTO items SELECT * FROM merge_<ticket>.items ON CONFLICT (id) DO NOTHING;
   INSERT INTO field_definitions SELECT * FROM merge_<ticket>.field_definitions ON CONFLICT (id) DO NOTHING;
   INSERT INTO project_list_entries SELECT * FROM merge_<ticket>.project_list_entries ON CONFLICT (id) DO NOTHING;
   INSERT INTO plan_lines SELECT * FROM merge_<ticket>.plan_lines ON CONFLICT (id) DO NOTHING;
   INSERT INTO project_item_settings SELECT * FROM merge_<ticket>.project_item_settings
     ON CONFLICT ("projectId", "itemId") DO NOTHING;
   INSERT INTO assets SELECT * FROM merge_<ticket>.assets ON CONFLICT (id) DO NOTHING;
   INSERT INTO asset_assignments SELECT * FROM merge_<ticket>.asset_assignments ON CONFLICT (id) DO NOTHING;
   INSERT INTO transfers SELECT * FROM merge_<ticket>.transfers ON CONFLICT (id) DO NOTHING;
   INSERT INTO transfer_lines SELECT * FROM merge_<ticket>.transfer_lines ON CONFLICT (id) DO NOTHING;

   -- movements and edit_requests together, oldest first: a request is created after its target movement, and the
   -- rows written at its approval (void, replacement, issue) after the request.
   DO $merge$
   DECLARE r record; n integer;
   BEGIN
     FOR r IN SELECT 'M' AS t, id, "createdAt" FROM merge_<ticket>.movements
              UNION ALL SELECT 'E', id, "createdAt" FROM merge_<ticket>.edit_requests
              ORDER BY "createdAt", id
     LOOP
       IF r.t = 'M' THEN
         INSERT INTO movements SELECT * FROM merge_<ticket>.movements WHERE id = r.id ON CONFLICT (id) DO NOTHING;
       ELSE
         INSERT INTO edit_requests SELECT * FROM merge_<ticket>.edit_requests WHERE id = r.id ON CONFLICT (id) DO NOTHING;
         GET DIAGNOSTICS n = ROW_COUNT;
         IF n = 1 THEN INSERT INTO merge_<ticket>.inserted_requests VALUES (r.id); END IF;   -- a live row is never back-linked
       END IF;
     END LOOP;
   END $merge$;

   -- the back-links, only on the requests this merge inserted (a request that was PENDING in the dump and approved in
   -- production since has NULL staged links; it is not in inserted_requests and is never touched)
   UPDATE edit_requests e SET "voidMovementId" = l."voidMovementId", "replacementMovementId" = l."replacementMovementId"
     FROM merge_<ticket>.edit_request_links l
    WHERE e.id = l.id AND e."companyId" = '<companyId>' AND e.id IN (SELECT id FROM merge_<ticket>.inserted_requests);

   INSERT INTO sync_commands SELECT * FROM merge_<ticket>.sync_commands ON CONFLICT ("companyId", id) DO NOTHING;
   INSERT INTO audit_logs SELECT * FROM merge_<ticket>.audit_logs ON CONFLICT (id) DO NOTHING;
   SELECT count(*) FROM movements WHERE "companyId" = '<companyId>';   -- and the other tables: check against the plan
   COMMIT;                                                             -- or ROLLBACK
   ```
7. **Do not UPDATE or un-void anything in `movements`.** The trigger `movements_value_rules` refuses an un-void for every
   role, and the append-only grants refuse the rest. For the ledger, prefer re-entry through the app over INSERTing old
   movements: an old movement put back into a live ledger changes the value of everything after it, and the
   negative-stock check the app runs does not run for raw SQL.
8. **Drop the scratch schema** (as the superuser): `DROP SCHEMA merge_<ticket> CASCADE;`

### C4. Afterwards

1. **Recompute every ledger you touched**, dry run first, then `--execute`, per item
   (`docs/runbooks/replay-failure.md` step 5: `valuation-recompute.js --company <companyId> [--item <itemId>]`).
2. Run the ledger reconciliation (`ledger-reconcile`, `docs/runbooks/monitoring.md`) and check it reports nothing for
   the company.
3. **Offline devices.** A device holding queued commands from before the merge replays them through `sync_commands`. Ask
   the company to sync every device before the merge, and to sign in again after it if `users` were touched.
4. Write the plan, the SQL that ran and the counts into the incident record. Delete the side
   databases and the extract folder (the scratch schema was dropped in C3 step 8).

## Drill log

A drill proves the procedure and the timing. Run one before the pilot goes live and then every quarter.
Columns: date, the backup used, wall-clock duration, the checks that passed, who ran it.

**Running the quarterly drill (M16 Task 14, audit-17 B1).**

1. Fetch and decrypt the newest object as in B1 to B3. Those steps stay manual: the age key is the owner's.
2. Check out the commit that production runs, so the migrations match the dump. The drill compares the two sets and,
   if they differ, refuses and names the differing migrations.
3. Run the drill:

   ```bash
   mkdir -p out/drill
   bash scripts/offsite-drill.sh out/backups/<YYYY-MM-DDTHH>.dump --keep out/drill
   ```

   It takes a file, never a URL, so it cannot reach production. It restores the dump with `restore.sh` into a
   throwaway role-less `postgres:16`. On the same server it builds a reference database with
   `prisma migrate deploy` as `raseed_owner`, then diffs the two with `schema_snapshot`
   (`scripts/lib/pg-compare.sh`). The diff covers:
   - relation owners and the RLS enabled and forced flags;
   - table, column, function, schema and default ACLs;
   - columns, constraints and indexes;
   - policy bodies (USING and WITH CHECK, roles, command);
   - triggers and functions (`pg_get_functiondef`);
   - enums.

   It also checks FORCE RLS, the app roles and `raseed_backup`. Any difference fails the drill and is printed, with
   `-` for the reference and `+` for the restored copy. It ends with the duration and a ready drill-log row.

   Before the compare it checks the copy holds data, because a `--schema-only` dump or a dump of empty tables
   restores cleanly and matches the schema. It refuses fewer companies than `--min-companies N` (default 1; pass
   roughly production's count), an empty `_prisma_migrations`, or no rows at all in the tables with a `companyId`.
   It also refuses any schema other than `public` in either database, naming it, because only `public` is compared.
4. **Manual, on the kept copy.** `--keep` leaves the container running after a pass and writes
   `out/drill/offsite-drill.env`, which holds the superuser URL and the four role URLs of the restored copy. Use that
   file in the next two steps.
   - **Sign-in on a scratch API.** Run the API image (built as `staging-smoke.sh` does) with the four URLs from the
     file, `NODE_ENV=development`, `EMAIL_PROVIDER=fake`, no payment provider and throwaway JWT secrets. Check
     `GET /api/health/ready`, then sign in as the synthetic user. Pass the credentials from
     `out/synthetic/credentials.txt` through the environment, never as arguments. Then make one tenant read:
     `GET /api/me` and the item list. The sign-in bumps `sessionVersion` in the scratch copy only, and no email
     leaves.
   - **Extraction (checklist line 5).** Run `bash scripts/extract-tenant.sh "<SUPERUSER_URL>" <synthetic companyId>
     out/drill/extract`. Check that `companies.csv` holds exactly one row.
5. Clean up: `docker rm -f <DRILL_CONTAINER>`, then `rm -r out/drill`, then delete the plaintext dump (B8). Write the
   row below.

`scripts/ops-job-test.sh` step 4b runs the drill on its own encrypted dump. It also plants changes in copies of
the restored database and checks that the drill rejects each one:
- a policy's USING body;
- a revoked column grant;
- a missing migration row;
- a `--schema-only` dump, emptied companies, and empty tenant tables;
- `--min-companies` above the real count;
- an extra schema.

| Date | Backup used | Duration | Checks | By |
|---|---|---|---|---|
| 2026-12-11 | local: `raseed_test` dumped by `backup.sh` (restore A on the same cluster, B into a role-less container) | 31 s (whole drill, both copies) | row counts equal for all public tables; FORCE RLS flags, policies and grants identical; four app roles non-superuser and NOBYPASSRLS; `raseed_backup` is BYPASSRLS, SELECT only; `raseed_app` logs in | M9 Task 7 (agent) |
| 2026-12-11 | local: ops image, `raseed_test` encrypted by `docker/ops/backup.sh` to a throwaway age key and a local object store stub, decrypted and restored with the real `restore.sh` | 54 s (whole test) | `scripts/ops-job-test.sh`: daily and 1st-of-month monthly objects, no plaintext, decrypt + restore into a role-less server, counts and RLS/grants identical, failure paths, extraction, synthetic check | M9 Task 7 (agent) |
| 2026-12-11 | REAL offsite: `daily/2026-12-11.dump.age` (329 KB) from R2, written by the `backup` cron service's first run; fetched with rclone, decrypted with the owner's age key, restored with `restore.sh` into a fresh role-less `postgres:16` | about 2 min (not timed precisely) | all 28 public tables restored; counts equal to production for 27, `audit_logs` 85 vs 86 (one synthetic-check login after the backup); `raseed_backup` reads every restored table. NOT checked this time: RLS flags/policies diff and a sign-in on a scratch API | agent, owner's go |
| 2026-12-15 | local: ops image, `raseed_test` encrypted by `docker/ops/backup.sh`, decrypted, then `offsite-drill.sh` (203022 bytes) | 24 s (drill; restore 10 s) | `scripts/ops-job-test.sh` step 4b: schema equal to a `migrate deploy` reference (43 migrations, 1272 lines: RLS flags, ACLs, 57 column grants, 40 policy bodies, 8 triggers, 6 functions); FORCE RLS on 28 tables; planted policy body, revoked column grant and missing migration each refused | M16 Task 14 (agent) |
| (owed) | a real offsite backup through `scripts/offsite-drill.sh` (the RLS/policy diff is now scripted), plus the manual sign-in on a scratch API and the extraction | | | next quarterly drill (due 2027-03-11) |
