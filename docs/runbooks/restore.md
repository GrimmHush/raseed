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
| A bad deploy or a deleted table, Railway and its volume are fine | A. Railway volume backup |
| The Postgres volume or the project is lost, or you want a copy to inspect | B. Offsite backup |
| One customer needs their data back, everyone else must stay untouched | C. Single tenant (extraction only; the merge is not built) |

## A. Railway volume backup

1. Postgres service, **Backups**, pick the backup, **Restore**. This overwrites the live volume, so stop
   the `api` service first (scale to zero, or remove its deployment). Anything written after the backup
   is lost.
2. Start `api` again, check `curl -s https://raseedstock.com/api/health/ready` returns
   `{"status":"ok","db":"up"}`, sign in, and look at the numbers you expect.
3. If the Backups tab shows nothing, the volume backups were never enabled (owner item). Go to B.

## B. Offsite backup (encrypted, another provider)

Objects are `daily/YYYY-MM-DDTHH.dump.age` (UTC date and hour of the run: one object per 6-hourly run, M16-l) and
`monthly/YYYY-MM.dump.age` (the last run of the 1st) in the bucket (D-082). Objects written before M16 have no hour
(`daily/YYYY-MM-DD.dump.age`, one a day); they expire under the same 35-day rule and restore the same way. They are
`pg_dump --format=custom` output encrypted with `age` to the owner's public key. Decrypting needs the
private key, which is kept offline in the password manager. **Without that key no offsite backup can be
read.**

1. List and fetch (rclone is installed on the workstation, or run it from the ops image, see below).
   Set the remote through the environment so nothing is written to disk; the values are the bucket's
   S3 endpoint and a read-only key, from the password manager:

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

## C. Single tenant (one customer's data)

**Built:** extraction to CSV from a side database. **Not built:** merging that data back into production.
Treat the merge as a manual, supervised job and write its plan with the owner before running it.

1. Do B steps 1 to 6 into a SIDE database (never production). Use a new Postgres service or a scratch
   database; never the production host.
2. Extract the company (UUID from the platform console, or `SELECT id, name FROM companies` on the side
   database):

   ```bash
   export PROTECTED_DB_HOST=<production Postgres host>     # the script refuses a URL on this host
   bash scripts/extract-tenant.sh "<superuser URL of the SIDE database>" <companyId> out/extract-<name>
   ```

   It writes `companies.csv` and one CSV per table that has a `"companyId"` column, from a read-only
   session. `users.csv`, `password_reset_tokens.csv` and `email_verification_tokens.csv` hold hashes: delete them
   before sharing the folder with anyone.
3. To give the customer their data, the CSVs (items, movements, invoices, and so on) are the deliverable.
   To put it back, plan with the owner: ledger tables are append-only and `movements` has no UPDATE
   privilege, so a merge is an INSERT of missing rows in dependency order as `raseed_owner`, followed by a
   valuation recompute per ledger (see `docs/runbooks/replay-failure.md`). Do not improvise it.
4. Delete the side database and the extract folder when done.

## Drill log

A drill proves the procedure and the timing. Run one before the pilot goes live and then every quarter.
Columns: date, the backup used, wall-clock duration, the checks that passed, who ran it.

| Date | Backup used | Duration | Checks | By |
|---|---|---|---|---|
| 2026-12-11 | local: `raseed_test` dumped by `backup.sh` (restore A on the same cluster, B into a role-less container) | 31 s (whole drill, both copies) | row counts equal for all public tables; FORCE RLS flags, policies and grants identical; four app roles non-superuser and NOBYPASSRLS; `raseed_backup` is BYPASSRLS, SELECT only; `raseed_app` logs in | M9 Task 7 (agent) |
| 2026-12-11 | local: ops image, `raseed_test` encrypted by `docker/ops/backup.sh` to a throwaway age key and a local object store stub, decrypted and restored with the real `restore.sh` | 54 s (whole test) | `scripts/ops-job-test.sh`: daily and 1st-of-month monthly objects, no plaintext, decrypt + restore into a role-less server, counts and RLS/grants identical, failure paths, extraction, synthetic check | M9 Task 7 (agent) |
| 2026-12-11 | REAL offsite: `daily/2026-12-11.dump.age` (329 KB) from R2, written by the `backup` cron service's first run; fetched with rclone, decrypted with the owner's age key, restored with `restore.sh` into a fresh role-less `postgres:16` | about 2 min (not timed precisely) | all 28 public tables restored; counts equal to production for 27, `audit_logs` 85 vs 86 (one synthetic-check login after the backup); `raseed_backup` reads every restored table. NOT checked this time: RLS flags/policies diff and a sign-in on a scratch API | agent, owner's go |
| (owed) | a real offsite backup, with the RLS/policy diff and a sign-in on a scratch API | | | next quarterly drill |
