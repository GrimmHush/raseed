# 17 Backups and Disaster Recovery

*M16 (2026-12-15, branch `m16-checklists-15-18`, record in `docs/M16-CLOSEOUT.md`). Lines ticked in M9 keep their
dated evidence. Where M16 changed what they describe, an "M16" note follows. Lines M16 closes carry an "M16 evidence"
pointer: a `file:symbol`, a test name, a commit or a D-number. The audit is
`.superpowers/sdd/2026-12-15-m16-checklists-15-18/audit-17.md`. Lines that a decision meets differently are ticked
"Amended", with the D-entry. What is left is marked **[owner]**.*

## Targets
- [x] **[owner]** RPO (maximum acceptable data loss) defined, e.g. 1 hour — evidence: **6 hours**, decided by the owner on 2026-12-11 (D-084); the offsite backup runs every 6 hours to meet it
- [x] **[owner]** RTO (maximum acceptable downtime) defined, e.g. 4 hours — evidence: **4 hours**, decided by the owner on 2026-12-11 (D-084)

## Backups [v1]
- [x] N/A: Automated daily Postgres backups on Railway confirmed enabled and retained per policy — Railway volume backup schedules need a Pro workspace and this project is not on one (checked 2026-12-11). The offsite backup below is the only backup layer, which is why it runs every 6 hours (D-084). Revisit if the workspace moves to Pro.
- [x] Point-in-time recovery (WAL archiving) enabled if the plan supports it, or more frequent logical backups to meet RPO (no PITR on this plan. Logical dumps every 6 hours (`backup` cron `30 */6 * * *` UTC) meet the 6 hour RPO, D-084.) — evidence: the first scheduled run started 2026-12-11 12:30:05 UTC, exited after 24 s (`railway cron list --service backup`), and logged `backup: wrote daily/2026-12-11.dump.age (330334 bytes)` then `backup: done`.
  - M16 (ruling M16-l, D-140): the dated log above shows the old object name. Each run now writes `daily/YYYY-MM-DDTHH.dump.age`, so all four runs a day are kept. Before, every run overwrote the day's object, and only the last run of a past day survived. Test: `scripts/ops-job-test.sh` (the M16-l block: runs at `2026-12-02T06` and `T12` keep two objects, and a re-run at `T12` replaces its object; `cb3b96b`).
- [x] Independent offsite backup: nightly `pg_dump` to separate object storage (different provider/account), encrypted — evidence (2026-12-11): Railway cron service `backup` runs `docker/ops/backup.sh` every 6 hours as the read-only `raseed_backup` role, encrypts with `age` and uploads to Cloudflare R2 bucket `raseed-backups` (EU jurisdiction, a different provider); the first run wrote `daily/2026-12-11.dump.age` (329050 bytes); D-082, D-084
  - M16: the object names are hour-stamped since D-140, which supersedes D-082's and D-084's wording on names.
- [x] Backup retention: e.g. 7 daily, 4 weekly, 12 monthly **[owner]** — evidence: R2 lifecycle rules `daily/` 35 days, `monthly/` 400 days, `.incoming/` 1 day, confirmed by the owner on 2026-12-11 (`docs/runbooks/monitoring.md`)
- [x] N/A: Uploaded files and import originals backed up too — import workbooks are read in memory (`apps/api/src/imports/imports.controller.ts`, multer `memoryStorage`) and only their hash and parsed rows are stored (`import_jobs`), and there are no other stored uploads (`imageUrl` is a link); D-082
- [x] Backup success and size monitored; failure alerts — evidence (2026-12-11): the job logs the object size (`backup: wrote daily/2026-12-11.dump.age (329050 bytes)` in the `backup` service log) and pings the Better Stack heartbeat `backup` (6 h period, 1 h grace; Up). A missed ping or `/fail` opens an incident: proven live on the same mechanism with a `/fail` ping to the `synthetic` heartbeat, which opened an incident and emailed the owner; `backup.sh` sending `/fail` on error is tested in `scripts/ops-job-test.sh`.
  - M16 (D-140): an optional database-size check pings a separate `db-size` heartbeat (`docker/ops/backup.sh` `check_db_size`, `scripts/ops-job-test.sh` §9). **[owner]**: create the heartbeat and set the two variables.

## Restore [v1]
- [x] Documented restore procedure in `docs/runbooks/restore.md`, step by step — evidence: `docs/runbooks/restore.md` (Railway volume, offsite with `age -d`, single tenant); commands match `scripts/restore.sh`, `scripts/extract-tenant.sh`
  - M16 (Task 13): §A now says Railway volume backups are not available on this plan (go to B). §B lists the hour-stamped objects. §C is rewritten (next line). Every restore re-applies the deletion register (D-133).
- [x] Restore drill performed before pilot and then quarterly; time taken recorded against RTO — evidence: `docs/runbooks/restore.md` drill log: two local drills (31 s, 54 s) and the first REAL offsite drill on 2026-12-11 (`daily/2026-12-11.dump.age` from R2, about 2 minutes against a 4 hour RTO). The next drill is due by 2027-03-11 and owes the RLS/policy diff and a sign-in on a scratch API.
  - M16 (D-141): the RLS and policy diff is now scripted. `scripts/offsite-drill.sh` restores a decrypted dump into a throwaway `postgres:16` and compares column grants, policy bodies, triggers and functions with a `migrate deploy` reference. Proof: `scripts/ops-job-test.sh` step 4b and the drill-log row of 2026-12-15 (`1f149be`, `f88ba1d`). `--keep` leaves the copy up for the scratch-API sign-in, which stays manual at the next real drill.
- [x] Single-tenant restore procedure (restore a backup to a side database, extract one company's data, merge) documented, since one customer may need recovery without affecting others (extraction is built and tested, `scripts/extract-tenant.sh`, `scripts/ops-job-test.sh`; the merge back into production is NOT built, `docs/runbooks/restore.md` C)
  - M16 evidence (ruling M16-n, D-141): `docs/runbooks/restore.md` "C. Single tenant: extract, diff, then a supervised manual merge" (`501b087`, `e3344ab`, `030a82c`). It covers:
    - the three cases;
    - an owner-approved plan, loaded into a staging schema a superuser creates;
    - one `raseed_owner` transaction with `app.current_company_id` set;
    - foreign-key insert order, with movements and edit requests interleaved and each table's own conflict key;
    - `valuation:recompute` afterwards.

    It was rehearsed on two scratch databases for a whole company lost (case (c)): 14 tables restored, a re-run changed nothing, and the negative controls were refused. The merge is manual by ruling; a `diff-tenant.sh` tool is deferred.
  - M16 final fix wave (final review I2, `3f2cb50`): C3 now stages every table from one list (`merge_<ticket>.tables`, read by steps 2, 3, 4 and 6 and the reset), normalises pasted plan ids, has a reset after a failed merge, merges billing in case (c), and notes the `createdAt` order the ledger merge relies on. Re-rehearsed verbatim on scratch databases: the runbook before the fix fails at step 4 on the common path; the fixed one merges case (a) (with a forced foreign-key failure, the reset and a second round; a re-run changes nothing) and case (c) (24 tables equal to the side).

## Disaster scenarios
- [x] Accidental mass void or bad import in one tenant: recover via ledger (voids are reversible) or import reversal
  - Amended (D-145, D-141): voids are **not** reversible. D-020 forbids voiding a VOID, and D-120's trigger refuses an un-void for every role. The recovery:
    - a bad import is undone (`POST /imports/:id/undo`, D-121, `test/imports-undo.e2e-spec.ts`);
    - voided movements are re-entered from the voided originals and their `MOVEMENT_VOIDED` audit rows: `docs/runbooks/mass-void.md` (ruling M16-m, `501b087`). There is no re-entry CLI by ruling.
- [x] Bad migration: tested rollback or forward-fix plan for every migration
  - Amended (ruling M16-m, D-141): forward-fix only, since Prisma has no down migrations.
    - Every migration from `20261215180000` on starts with `-- Rollback: <how to undo or fix forward>`. `scripts/check-migration-headers.mjs` enforces it in `pnpm lint`; tests in `scripts/check-migration-headers.test.mjs`, including "the repository migrations all pass".
    - `docs/runbooks/rollback.md` §3: expand and contract; a failed release leaves its earlier migrations applied.
    - The earlier migrations are exempt. The CI upgrade-with-data job is deferred (CI minutes).
- [x] Railway region outage: documented plan to restore offsite backup to another provider, with DNS cutover — evidence: `docs/runbooks/region-outage.md` (written, not rehearsed)
  - M16 (audit-17): still not rehearsed as a whole. Its restore half is what `scripts/offsite-drill.sh` rehearses at each quarterly drill (D-141). The DNS cutover to another provider is not rehearsed.
- [ ] Lost access to Railway account: owner and backup owner, 2FA recovery codes stored safely (owner: name a backup owner and store the 2FA recovery codes)
  - M16: still **[owner]**. `docs/runbooks/region-outage.md` and `docs/runbooks/restore.md` no longer assume a password manager: the owner has none (`docs/AGENT-HANDOVER.md` §1). The account list is in `docs/runbooks/access-review.md`. A second sealed copy of the `age` private key with the backup owner is recommended (audit-17).
  - *2026-12-18 audit: OWNER (name backup owner, store recovery codes).*
- [x] Leaked credentials: rotation runbook for DB, JWT keys, payment keys, email/SMS keys — evidence: `docs/runbooks/credential-rotation.md` (DB roles, JWT, Paystack, Resend, Sentry, bucket keys, age key). It has no SMS keys because the app sends no SMS.

## Verify before done
- [x] Restore drill log with date, backup used, duration, and checks performed (row counts, reconciliation job) — evidence: `docs/runbooks/restore.md` "Drill log", including the real offsite drill of 2026-12-11 (all 28 public tables, counts equal but for one audit row written after the backup)
- [x] Offsite backup file listing and decryption test — evidence (2026-12-11): the real offsite drill listed and fetched `daily/2026-12-11.dump.age` from R2 with rclone and decrypted it with the owner's age key before restoring (`docs/runbooks/restore.md` drill log)
- [ ] Single-tenant extraction tested on staging (owner: extraction is tested locally against `raseed_test` in `scripts/ops-job-test.sh`; staging needs a restored side database)
  - M16: there is no staging, so this means "on a restored real offsite backup" (D-145). At the next quarterly drill (due 2027-03-11), `scripts/offsite-drill.sh --keep` leaves the restored copy running. Run `scripts/extract-tenant.sh` against it for the synthetic company. **[owner]**: the R2 fetch and the `age` key.
  - *2026-12-18 audit: OWNER; next quarterly drill due 2027-03-11 (production backups are running: `daily/2026-12-18T12.dump.age`, `docs/runbooks/release-qa.md` items 21-22).*
