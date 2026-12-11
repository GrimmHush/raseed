# 17 Backups and Disaster Recovery

## Targets
- [x] **[owner]** RPO (maximum acceptable data loss) defined, e.g. 1 hour — evidence: **6 hours**, decided by the owner on 2026-12-11 (D-084); the offsite backup runs every 6 hours to meet it
- [x] **[owner]** RTO (maximum acceptable downtime) defined, e.g. 4 hours — evidence: **4 hours**, decided by the owner on 2026-12-11 (D-084)

## Backups [v1]
- [x] N/A: Automated daily Postgres backups on Railway confirmed enabled and retained per policy — Railway volume backup schedules need a Pro workspace and this project is not on one (checked 2026-12-11). The offsite backup below is the only backup layer, which is why it runs every 6 hours (D-084). Revisit if the workspace moves to Pro.
- [x] Point-in-time recovery (WAL archiving) enabled if the plan supports it, or more frequent logical backups to meet RPO (no PITR on this plan. Logical dumps every 6 hours (`backup` cron `30 */6 * * *` UTC) meet the 6 hour RPO, D-084.) — evidence: the first scheduled run started 2026-12-11 12:30:05 UTC, exited after 24 s (`railway cron list --service backup`), and logged `backup: wrote daily/2026-12-11.dump.age (330334 bytes)` then `backup: done`.
- [x] Independent offsite backup: nightly `pg_dump` to separate object storage (different provider/account), encrypted — evidence (2026-12-11): Railway cron service `backup` runs `docker/ops/backup.sh` every 6 hours as the read-only `raseed_backup` role, encrypts with `age` and uploads to Cloudflare R2 bucket `raseed-backups` (EU jurisdiction, a different provider); the first run wrote `daily/2026-12-11.dump.age` (329050 bytes); D-082, D-084
- [x] Backup retention: e.g. 7 daily, 4 weekly, 12 monthly **[owner]** — evidence: R2 lifecycle rules `daily/` 35 days, `monthly/` 400 days, `.incoming/` 1 day, confirmed by the owner on 2026-12-11 (`docs/runbooks/monitoring.md`)
- [x] N/A: Uploaded files and import originals backed up too — import workbooks are read in memory (`apps/api/src/imports/imports.controller.ts`, multer `memoryStorage`) and only their hash and parsed rows are stored (`import_jobs`), and there are no other stored uploads (`imageUrl` is a link); D-082
- [x] Backup success and size monitored; failure alerts — evidence (2026-12-11): the job logs the object size (`backup: wrote daily/2026-12-11.dump.age (329050 bytes)` in the `backup` service log) and pings the Better Stack heartbeat `backup` (6 h period, 1 h grace; Up). A missed ping or `/fail` opens an incident: proven live on the same mechanism with a `/fail` ping to the `synthetic` heartbeat, which opened an incident and emailed the owner; `backup.sh` sending `/fail` on error is tested in `scripts/ops-job-test.sh`.

## Restore [v1]
- [x] Documented restore procedure in `docs/runbooks/restore.md`, step by step — evidence: `docs/runbooks/restore.md` (Railway volume, offsite with `age -d`, single tenant); commands match `scripts/restore.sh`, `scripts/extract-tenant.sh`
- [x] Restore drill performed before pilot and then quarterly; time taken recorded against RTO — evidence: `docs/runbooks/restore.md` drill log: two local drills (31 s, 54 s) and the first REAL offsite drill on 2026-12-11 (`daily/2026-12-11.dump.age` from R2, about 2 minutes against a 4 hour RTO). The next drill is due by 2027-03-11 and owes the RLS/policy diff and a sign-in on a scratch API.
- [ ] Single-tenant restore procedure (restore a backup to a side database, extract one company's data, merge) documented, since one customer may need recovery without affecting others (extraction is built and tested, `scripts/extract-tenant.sh`, `scripts/ops-job-test.sh`; the merge back into production is NOT built, `docs/runbooks/restore.md` C)

## Disaster scenarios
- [ ] Accidental mass void or bad import in one tenant: recover via ledger (voids are reversible) or import reversal
- [ ] Bad migration: tested rollback or forward-fix plan for every migration
- [x] Railway region outage: documented plan to restore offsite backup to another provider, with DNS cutover — evidence: `docs/runbooks/region-outage.md` (written, not rehearsed)
- [ ] Lost access to Railway account: owner and backup owner, 2FA recovery codes stored safely (owner: name a backup owner and store the 2FA recovery codes)
- [x] Leaked credentials: rotation runbook for DB, JWT keys, payment keys, email/SMS keys — evidence: `docs/runbooks/credential-rotation.md` (DB roles, JWT, Paystack, Resend, Sentry, bucket keys, age key). It has no SMS keys because the app sends no SMS.

## Verify before done
- [x] Restore drill log with date, backup used, duration, and checks performed (row counts, reconciliation job) — evidence: `docs/runbooks/restore.md` "Drill log", including the real offsite drill of 2026-12-11 (all 28 public tables, counts equal but for one audit row written after the backup)
- [x] Offsite backup file listing and decryption test — evidence (2026-12-11): the real offsite drill listed and fetched `daily/2026-12-11.dump.age` from R2 with rclone and decrypted it with the owner's age key before restoring (`docs/runbooks/restore.md` drill log)
- [ ] Single-tenant extraction tested on staging (owner: extraction is tested locally against `raseed_test` in `scripts/ops-job-test.sh`; staging needs a restored side database)
