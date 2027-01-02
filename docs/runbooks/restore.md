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
  retention, export and billing checks (`docs/runbooks/tenant-deletion.md`, "Re-applying after a restore"). A line
  marked "restored on <date>, do not re-apply" (a company brought back on purpose by a C3 case (c) merge) is skipped.
- **Users stay out until both re-applies have run.** Until then a deleted company's users could sign in and see the
  restored data, the scheduled jobs could mail them, and a backup run would capture it all again. Keep the `web`
  service (the only public way in: the API has no public networking, `docs/DEPLOY-RAILWAY.md`) scaled to zero, or its
  deployment removed, and stop the `backup` cron service from running (it also calls the job route): clear its Cron
  schedule (`30 */6 * * *`, `docs/runbooks/monitoring.md`) and put it back afterwards. Pause the synthetic check at the
  same time (D-146 item 9): clear the `synthetic` cron service's schedule (`*/15 * * * *`) and pause its Better Stack
  heartbeat monitor, because the check signs in through the public site and would fail, alert and write audit rows
  while users are kept out; resume both with the backup cron, once `web` is back. **[owner]**: confirm that is the
  Railway control to use. All of these stay so until the register and the erasures are re-applied. The CLIs run over `railway ssh --service api`, which needs no public traffic (B step 7).
- **Then re-apply the erasures.** A backup taken before a de-identification brings the person back: name, email, phone,
  last sign-in details, authenticator and token rows. After the register, for every erasure in the privacy request log
  (`docs/runbooks/privacy-requests.md`, "Request log") done after the backup's time, oldest first, run the command the
  log recorded, with the same flags: `node dist/scripts/privacy-anonymise-user.js <userId> --execute
  [--company-deleted-next]`. It is safe to run on a user the backup already holds de-identified: the CLI looks for the
  user's `USER_ANONYMISED` audit row and refuses (`refusing: user <id> is already anonymised`) before it writes
  anything. `refusing: no user <id>` is expected for a user whose company the register has just deleted again. Any
  other refusal (the last active manager, the signup owner without `--company-deleted-next`) means the restored
  company differs from when the erasure ran: stop and ask the owner; do not edit the row by hand. The new placeholder
  name (`Former user #<n>`) may differ from the first one; note the re-run in the request log.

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

   **Then the item-minimum version sequence** (M17). `project_item_settings.version` takes its value from the global
   sequence `project_item_settings_version_seq`, so a version is never reused. A dump carries the sequence, but check
   that it is not behind the restored rows, so versions never go backwards. As the superuser of the restored database
   (RLS hides every row from the owner until a company is set, so `max(version)` would read as empty):

   ```sql
   SELECT setval('project_item_settings_version_seq',
     GREATEST((SELECT COALESCE(max("version"), 1) FROM "project_item_settings"),
              (SELECT last_value FROM "project_item_settings_version_seq")));
   ```

   It only ever raises the sequence, never lowers it. Run it before the API takes traffic (step 7).
7. Point the API at the restored database, with users kept out ("The rules, always"):
   1. Scale the `web` service to zero (or remove its deployment), and clear the `backup` service's Cron schedule. Also
      pause the synthetic check: clear the `synthetic` service's Cron schedule and pause its Better Stack heartbeat
      monitor (D-146 item 9).
   2. Update the four URLs (`DATABASE_URL`, `AUTH_DATABASE_URL`, `PLATFORM_DATABASE_URL`, `MIGRATION_DATABASE_URL`)
      to the new database and, on a new server, to the new role passwords from step 5. Redeploy `api` and wait for
      its deployment to pass Railway's health check.
   3. Re-apply the deletion register, then the erasures, over `railway ssh --service api` ("The rules, always").
   4. Only then bring `web` back, check `curl -s https://raseedstock.com/api/health/ready` returns
      `{"status":"ok","db":"up"}`, and sign in. Restore the `backup` Cron schedule in the backup-job steps below, and resume the synthetic check with it
      (put the `synthetic` Cron schedule `*/15 * * * *` back, resume its Better Stack heartbeat monitor).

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
   - Put its Cron schedule back (`30 */6 * * *`), run the `backup` service once and wait for its heartbeat, as
     monitoring.md describes. Then put the `synthetic` service's Cron schedule back (`*/15 * * * *`) and resume its
     Better Stack heartbeat monitor; the next run should ping without `/fail`.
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
| (a) Rows missing | an app hard delete (plan lines, project list entries, project item settings, an import undo of items, categories or assets), or operator SQL | The merge below. Ids are uuids, so re-inserting a row with its old id cannot collide with a newer row on its key. The per-company uniques can (`items (companyId, code)`, category names, `field_definitions (companyId, entity, key)`), and so can the uniques that span ALL companies (`users.email`, `users.phone`, `companies."signupEmailKey"`): the insert then fails and you rename or skip that row. |
| (b) Rows changed | last-write-wins edits (items, users, assets), voids | NOT a merge. An old value over a newer one is a business decision per row; fix it in the app. For the ledger it is impossible by design: an un-void is refused for every role (D-120), and a quantity rewrite is refused by the grants. Enter new movements through the app (`docs/runbooks/mass-void.md`). |
| (c) The whole company gone | only operator SQL, or `tenant:delete` (`docs/runbooks/tenant-deletion.md`) | Offer a restore only after the deletion rules allow it. Simplest technically (nothing live to conflict with), but check `users.email` and `users.phone`, which are unique across ALL companies (the owner may have signed up again), and invoice numbers. |

Billing is never merged from a backup unless the company is wholly gone: `invoices`, `payments`, `payment_attempts`,
`payment_attempt_outcomes`, `billing_notices` and `companies."nextInvoiceNumber"` stay as they are in
production. Check card payments against Paddle, and bank and other manual payments against the bank statement: Paddle has no
record of those.
Also leave out `user_mfa` and the token tables (users re-enrol; password resets are re-requested) and `item_balances`
(recomputed, never copied). Movement valuation columns (`unitCost`, `totalValue`, `sourceUnitCost`) come across but are
recomputed afterwards.

### C1. Extract (read-only)

1. Do B steps 1 to 6 into a SIDE database (never production). Use a new Postgres service or a scratch
   database; never the production host.
2. **Bring the side database to production's schema.** A dump from before a release has the older schema, and the
   columns would not line up. Run `prisma migrate deploy` as `raseed_owner` against the side database at production's
   current release sha before anything else. Do NOT run `db:release`: it is `migrate-release.js && seed.js`, and the
   seed would write rows into the side database.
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
   the target, and a row the customer deleted on purpose and is NOT in the plan (it must stay deleted). Only when the
   counts and the reconciliation are right, run it on production.
2. **A scratch schema, made by a superuser, and every staging table from one list.** `raseed_owner` has only CONNECT
   on the database and cannot create a schema, so a superuser creates it for the owner (and drops it at the end).
   Never stage in `public`: the owner's default privileges would give `raseed_app` DML on the staging tables.

   ```sql
   -- as the superuser of the target database
   CREATE SCHEMA merge_<ticket> AUTHORIZATION raseed_owner;
   ```

   Everything below is `raseed_owner`, on the target. `merge_<ticket>.tables` is THE list: steps 3, 4 and 6 and the
   recovery all read it, and every table on it is staged, whatever the case. A table the customer did not lose stays
   empty after step 4 and inserts nothing. `ord` is the insert order (parents first), `conflict` the table's own key,
   `kind` how step 4 filters it (`row`: by id; `pair`: by the two ids of its key; `company`: kept whole only when the
   company itself is in the plan, case (c)), `phase` when step 6 inserts it (1 before the ledger, 2 the ledger, 3
   after it).

   ```sql
   CREATE TABLE merge_<ticket>.tables (ord int PRIMARY KEY, tbl text NOT NULL UNIQUE, conflict text NOT NULL,
                                       kind text NOT NULL, phase int NOT NULL);
   INSERT INTO merge_<ticket>.tables (ord, tbl, conflict, kind, phase) VALUES
     ( 1, 'companies',                'id',                    'company', 1),
     ( 2, 'subscriptions',            'id',                    'company', 1),
     ( 3, 'projects',                 'id',                    'row',     1),
     ( 4, 'users',                    'id',                    'row',     1),   -- homeProjectId needs projects
     ( 5, 'invoices',                 'id',                    'company', 1),
     ( 6, 'payments',                 'id',                    'company', 1),   -- recordedById needs users
     ( 7, 'payment_attempts',         'id',                    'company', 1),
     ( 8, 'payment_attempt_outcomes', '"attemptId"',           'company', 1),
     ( 9, 'billing_notices',          'id',                    'company', 1),
     (10, 'import_jobs',              'id',                    'row',     1),   -- items, categories, plan_lines,
     (11, 'categories',               'id',                    'row',     1),   -- assets, movements point at it
     (12, 'items',                    'id',                    'row',     1),
     (13, 'field_definitions',        'id',                    'row',     1),
     (14, 'project_list_entries',     'id',                    'row',     1),
     (15, 'plan_lines',               'id',                    'row',     1),
     (16, 'project_item_settings',    '"projectId", "itemId"', 'pair',    1),
     (17, 'assets',                   'id',                    'row',     1),
     (18, 'asset_assignments',        'id',                    'row',     1),
     (19, 'transfers',                'id',                    'row',     1),
     (20, 'transfer_lines',           'id',                    'row',     1),
     (21, 'edit_requests',            'id',                    'row',     2),
     (22, 'movements',                'id',                    'row',     2),
     (23, 'sync_commands',            '"companyId", id',       'row',     3),
     (24, 'audit_logs',               'id',                    'row',     3),
     (25, 'stock_counts',             'id',                    'row',     3),
     (26, 'stock_count_lines',        'id',                    'row',     3);   -- names its count, item and movement
   DO $create$
   DECLARE t text;
   BEGIN
     FOR t IN SELECT tbl FROM merge_<ticket>.tables ORDER BY ord LOOP
       EXECUTE format('CREATE TABLE merge_<ticket>.%I (LIKE public.%I)', t, t);
     END LOOP;
   END $create$;
   ```
3. **Stream the rows, database to database** (psql from the `postgres:16` image, `scripts/lib/pg-docker.sh`). The
   source is the side database as its superuser; it reads past RLS, so the `WHERE` is the only filter. Both databases
   are at the same schema (C1 step 2), so the column order matches. Every table on the list is streamed; step 4 keeps
   only the approved rows:

   ```bash
   set -o pipefail
   for t in $(psql "<target raseed_owner URL>" -Atc "SELECT tbl FROM merge_<ticket>.tables ORDER BY ord"); do
     if [ "$t" = companies ]; then where="id = '<companyId>'"; else where="\"companyId\" = '<companyId>'"; fi
     psql "<SIDE superuser URL>" -c "\copy (SELECT * FROM $t WHERE $where) TO STDOUT" \
       | psql "<target raseed_owner URL>" -c "\copy merge_<ticket>.$t FROM STDIN" \
       || { echo "step 3 FAILED on $t: run the reset (step 6), then step 3 again"; break; }
   done
   ```
4. **Keep only the approved rows.** Step 3 streamed every row of the company, including rows the customer deleted on
   purpose after the backup (plan lines, list entries and item settings are hard-deleted by the app). Only the ids in the
   owner-approved plan (C2) may go back. Load the plan as a table, then filter every staged table against it; a table
   with no approved ids is emptied. The plan has one line per row: the table, its id, and for `project_item_settings`
   the item id as `key2` (its key is the pair `("projectId","itemId")`, `key1` = the project id); for `sync_commands`
   `key1` is the command id. **Case (c) only:** add the line `('companies', '<companyId>', NULL)`. It keeps the
   company's subscription and its billing whole (see "Case (c): billing" below); without it they are emptied. The ids
   are normalised before the filter (trimmed, and uuids lower-cased; a `sync_commands` id is the device's own string,
   so it is trimmed only), so a pasted upper-case or padded id still matches.

   ```sql
   CREATE TABLE merge_<ticket>.plan (tbl text NOT NULL, key1 text NOT NULL, key2 text);
   INSERT INTO merge_<ticket>.plan (tbl, key1, key2) VALUES ('plan_lines', '<approved id>', NULL);   -- one per approved row
   UPDATE merge_<ticket>.plan SET tbl = lower(trim(tbl));
   UPDATE merge_<ticket>.plan
      SET key1 = CASE WHEN tbl = 'sync_commands' THEN trim(key1) ELSE lower(trim(key1)) END, key2 = lower(trim(key2));
   DO $filter$
   DECLARE r record; whole boolean;
   BEGIN
     IF EXISTS (SELECT 1 FROM merge_<ticket>.plan WHERE tbl NOT IN (SELECT tbl FROM merge_<ticket>.tables)) THEN
       RAISE EXCEPTION 'the plan names a table that is not on the list: %', (SELECT string_agg(DISTINCT tbl, ', ')
         FROM merge_<ticket>.plan WHERE tbl NOT IN (SELECT tbl FROM merge_<ticket>.tables));
     END IF;
     whole := EXISTS (SELECT 1 FROM merge_<ticket>.plan WHERE tbl = 'companies' AND key1 = lower(trim('<companyId>')));
     FOR r IN SELECT tbl, kind FROM merge_<ticket>.tables ORDER BY ord LOOP
       IF r.kind = 'company' THEN
         IF NOT whole THEN EXECUTE format('DELETE FROM merge_<ticket>.%I', r.tbl); END IF;
       ELSIF r.kind = 'pair' THEN
         EXECUTE format('DELETE FROM merge_<ticket>.%I s WHERE NOT EXISTS (SELECT 1 FROM merge_<ticket>.plan p
           WHERE p.tbl = %L AND p.key1 = s."projectId"::text AND p.key2 = s."itemId"::text)', r.tbl, r.tbl);
       ELSE
         EXECUTE format('DELETE FROM merge_<ticket>.%I WHERE id::text NOT IN
           (SELECT key1 FROM merge_<ticket>.plan WHERE tbl = %L)', r.tbl, r.tbl);
       END IF;
     END LOOP;
   END $filter$;
   -- planned against kept, per table: equal on every `row` and `pair` line, or a planned id matched nothing (a typo,
   -- or a row that is not in the dump): look again before going on. A `company` line keeps every row in case (c), none
   -- otherwise.
   SELECT t.tbl, t.kind, (SELECT count(*) FROM merge_<ticket>.plan p WHERE p.tbl = t.tbl) AS planned,
          (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM merge_<ticket>.%I', t.tbl),
            false, true, '')))[1]::text::int AS kept
     FROM merge_<ticket>.tables t ORDER BY t.ord;
   ```

   A parent that is already live in the target need not be in the plan, but a child whose parent is neither live nor in
   the plan fails its foreign key and aborts the transaction in step 6: add the parent to the plan (the reset in
   step 6).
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
   `session_replication_role = replica` (it would skip the triggers). Every table on the list is inserted, parents
   first, each on its own key (`conflict`); an empty one inserts nothing. A collision on any OTHER unique (an item code,
   a user's email or phone, a company's `signupEmailKey`, an invoice number) aborts the whole transaction, which is what you want: nothing half-merged. The
   NOTICE lines give the rows each table inserted.

   ```sql
   BEGIN;
   SET LOCAL app.current_company_id = '<companyId>';
   DO $merge$
   DECLARE r record; e record; n integer;
   BEGIN
     IF (SELECT array_agg(tbl ORDER BY tbl) FROM merge_<ticket>.tables WHERE phase = 2)
        IS DISTINCT FROM ARRAY['edit_requests', 'movements'] THEN
       RAISE EXCEPTION 'phase 2 of the list must be exactly edit_requests and movements';
     END IF;
     FOR r IN SELECT tbl, conflict FROM merge_<ticket>.tables WHERE phase = 1 ORDER BY ord LOOP
       EXECUTE format('INSERT INTO public.%I SELECT * FROM merge_<ticket>.%I ON CONFLICT (%s) DO NOTHING',
                      r.tbl, r.tbl, r.conflict);
       GET DIAGNOSTICS n = ROW_COUNT;
       RAISE NOTICE '% inserted %', r.tbl, n;
     END LOOP;

     -- movements and edit_requests together, oldest first: a request is created after its target movement, and the
     -- rows written at its approval (void, replacement, issue) after the request.
     FOR e IN SELECT 'M' AS t, id, "createdAt" FROM merge_<ticket>.movements
              UNION ALL SELECT 'E', id, "createdAt" FROM merge_<ticket>.edit_requests
              ORDER BY "createdAt", id
     LOOP
       IF e.t = 'M' THEN
         INSERT INTO movements SELECT * FROM merge_<ticket>.movements WHERE id = e.id ON CONFLICT (id) DO NOTHING;
       ELSE
         INSERT INTO edit_requests SELECT * FROM merge_<ticket>.edit_requests WHERE id = e.id ON CONFLICT (id) DO NOTHING;
         GET DIAGNOSTICS n = ROW_COUNT;
         IF n = 1 THEN INSERT INTO merge_<ticket>.inserted_requests VALUES (e.id); END IF;   -- a live row is never back-linked
       END IF;
     END LOOP;

     -- the back-links, only on the requests this merge inserted (a request that was PENDING in the dump and approved in
     -- production since has NULL staged links; it is not in inserted_requests and is never touched)
     UPDATE edit_requests x SET "voidMovementId" = l."voidMovementId", "replacementMovementId" = l."replacementMovementId"
       FROM merge_<ticket>.edit_request_links l
      WHERE x.id = l.id AND x."companyId" = '<companyId>' AND x.id IN (SELECT id FROM merge_<ticket>.inserted_requests);

     FOR r IN SELECT tbl, conflict FROM merge_<ticket>.tables WHERE phase = 3 ORDER BY ord LOOP
       EXECUTE format('INSERT INTO public.%I SELECT * FROM merge_<ticket>.%I ON CONFLICT (%s) DO NOTHING',
                      r.tbl, r.tbl, r.conflict);
       GET DIAGNOSTICS n = ROW_COUNT;
       RAISE NOTICE '% inserted %', r.tbl, n;
     END LOOP;
   END $merge$;
   SELECT count(*) FROM movements WHERE "companyId" = '<companyId>';   -- and the other tables: check against the plan
   COMMIT;                                                             -- or ROLLBACK
   ```

   **The ledger order assumes `createdAt` follows cause.** A request's `createdAt` is later than its target movement's,
   and the movements written at its approval are later than the request. Rows written by hand, or a server clock that
   went back, can break that; the merge then fails on `edit_requests_companyId_movementId_fkey` (a request before its
   target movement) or `movements_companyId_editRequestId_fkey` (an approval's movement before its request). Do not
   reorder by hand: stop, and take it to the owner and the second reader with the two rows' ids and `createdAt`.

   **The reset, if step 3, 4 or 6 fails** (a foreign key, a unique, a plan line naming no listed table, a broken
   stream, anything). A failed step 6 is aborted and wrote nothing: `ROLLBACK;` first. Then as `raseed_owner` empty the
   staging tables and drop the tables steps 4 and 5 made (`IF EXISTS`: a failure in step 3 or 4 comes before some of
   them exist):

   ```sql
   DO $reset$
   DECLARE t text;
   BEGIN
     FOR t IN SELECT tbl FROM merge_<ticket>.tables ORDER BY ord LOOP
       EXECUTE format('TRUNCATE merge_<ticket>.%I', t);
     END LOOP;
   END $reset$;
   DROP TABLE IF EXISTS merge_<ticket>.edit_request_links, merge_<ticket>.inserted_requests, merge_<ticket>.plan;
   ```

   Then fix the cause (for a foreign key: add the missing parent to the plan, with the owner's approval) and run steps
   3, 4, 5 and 6 again. The list and the empty staging tables stay.

   **Case (c): billing.** Billing is merged from the backup only when the company is wholly gone (the rule above C1).
   With the company in the plan, step 6 inserts its subscription, `invoices`, `payments`, `payment_attempts`,
   `payment_attempt_outcomes` and `billing_notices` in that order, after `users`, and `companies."nextInvoiceNumber"`
   comes back with the company row. `payments."platformAdminId"` and `billing_notices."planPriceId"` point at global
   tables (`platform_admins`, `plan_prices`); a row whose admin or price is gone fails its foreign key (the reset
   above, then ask the owner). The backup holds the billing up to its own time only: compare it with Paddle's records
   (card payments) and the bank statement (manual payments, which Paddle does not know),
   and for a company removed by `tenant:delete` with the billing file saved before the deletion
   (`docs/runbooks/tenant-deletion.md` step 3, which is kept 7 years in two places, Ruling M16-r). A payment made after
   the backup's time is taken from Paddle's records or the bank statement, never typed in by hand (D-146 item 8); **[owner]**: how it is
   entered (there is no tool for it).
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
4. **Case (c) of a company removed by `tenant:delete`:** add "restored on <date>, do not re-apply" (UTC date, the
   ticket) beside its line in the deletion register (`docs/runbooks/tenant-deletion.md` step 6). Without it the next full
   restore re-applies the line and deletes the company again ("The rules, always").
5. Write the plan, the SQL that ran and the counts into the incident record. Delete the side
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

   **Not compared / known limits.**
   - Function bodies are flattened before they are compared (`scripts/lib/pg-compare.sh` escapes newlines as `\n`), so a
     body with a literal `\n` and the same body with a real newline compare equal.
   - A CHECK constraint is compared as Postgres rewrites it (`pg_get_constraintdef`), not as the migration wrote it.
   - Database-level grants (`GRANT CONNECT ON DATABASE` and similar) are not compared.
   - Only the `public` schema is compared; a database with any other schema is refused, naming it.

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
| 2026-12-18 | REAL offsite: `daily/2026-12-18.dump.age` (382206 bytes; 380467 decrypted) from R2, fetched and decrypted in the ops image (key on stdin), restored by `offsite-drill.sh` from a worktree of `origin/release` (M13) into a role-less `postgres:16` | 43 s (restore 15 s) | 31 public tables, 3774 rows; schema equal to a `migrate deploy` reference (30 migrations, 1097 lines: RLS flags, ACLs, column grants, policy bodies, triggers, functions); FORCE RLS on 25 tables; app roles NOBYPASSRLS; `raseed_backup` SELECT only. Also the M14 to M20 release rehearsal (`release-rehearsal.md` log). NOT done: the manual sign-in on a scratch API and the extraction | agent, owner's go ("do those one by one") |
| 2026-12-20 | Not an offsite object: the 2026-12-20 release's pre-push `pg_dump` of production (485983 bytes), restored by `offsite-drill.sh` from a worktree of `origin/release` into a role-less `postgres:16` | 39 s (restore 14 s) | 43 public tables, 4043 rows; schema equal to a `migrate deploy` reference (54 migrations): RLS flags, ACLs, column grants, policy bodies, triggers, functions; FORCE RLS on 35 tables; app roles NOBYPASSRLS; `raseed_backup` SELECT only | Claude (agent), for the release rehearsal |
| (owed) | a real offsite backup through `scripts/offsite-drill.sh` (the RLS/policy diff is now scripted), plus the manual sign-in on a scratch API and the extraction | | | next quarterly drill (due 2027-03-11) |
