# 17 Backups and Disaster Recovery

## Targets
- [ ] **[owner]** RPO (maximum acceptable data loss) defined, e.g. 1 hour (owner: proposed default 24 hours, D-084)
- [ ] **[owner]** RTO (maximum acceptable downtime) defined, e.g. 4 hours (owner: proposed default 4 hours, D-084)

## Backups [v1]
- [ ] Automated daily Postgres backups on Railway confirmed enabled and retained per policy (owner: confirm in the Postgres service's Backups tab; daily, at least 7 days)
- [ ] Point-in-time recovery (WAL archiving) enabled if the plan supports it, or more frequent logical backups to meet RPO (owner: not built. The 24 hour RPO default relies on the nightly dumps, D-084; PITR depends on the Railway plan)
- [ ] Independent offsite backup: nightly `pg_dump` to separate object storage (different provider/account), encrypted (owner: `docker/ops/backup.sh` and the ops image are built and tested end to end locally, `69644f6`, `scripts/ops-job-test.sh`, D-082; running it needs the bucket, the age key pair and the go to create `raseed_backup` and the cron service)
- [ ] Backup retention: e.g. 7 daily, 4 weekly, 12 monthly **[owner]** (owner: lifecycle defaults are `daily/` 35 days and `monthly/` 400 days, `docs/runbooks/monitoring.md`; the policy is the owner's)
- [x] N/A: Uploaded files and import originals backed up too — import workbooks are read in memory (`apps/api/src/imports/imports.controller.ts`, multer `memoryStorage`) and only their hash and parsed rows are stored (`import_jobs`), and there are no other stored uploads (`imageUrl` is a link); D-082
- [ ] Backup success and size monitored; failure alerts (owner: the job logs the object size and pings a heartbeat, `/fail` on any failure; the Better Stack heartbeat is the owner's to create)

## Restore [v1]
- [x] Documented restore procedure in `docs/runbooks/restore.md`, step by step — evidence: `docs/runbooks/restore.md` (Railway volume, offsite with `age -d`, single tenant); commands match `scripts/restore.sh`, `scripts/extract-tenant.sh`
- [ ] Restore drill performed before pilot and then quarterly; time taken recorded against RTO (owner: local drills are logged in `docs/runbooks/restore.md` (2026-12-11, 31 s and 54 s); a drill from a real offsite backup into a scratch database is owed and needs the owner's go, because it pulls production data to a workstation)
- [ ] Single-tenant restore procedure (restore a backup to a side database, extract one company's data, merge) documented, since one customer may need recovery without affecting others (extraction is built and tested, `scripts/extract-tenant.sh`, `scripts/ops-job-test.sh`; the merge back into production is NOT built, `docs/runbooks/restore.md` C)

## Disaster scenarios
- [ ] Accidental mass void or bad import in one tenant: recover via ledger (voids are reversible) or import reversal
- [ ] Bad migration: tested rollback or forward-fix plan for every migration
- [x] Railway region outage: documented plan to restore offsite backup to another provider, with DNS cutover — evidence: `docs/runbooks/region-outage.md` (written, not rehearsed)
- [ ] Lost access to Railway account: owner and backup owner, 2FA recovery codes stored safely (owner: name a backup owner and store the 2FA recovery codes)
- [x] Leaked credentials: rotation runbook for DB, JWT keys, payment keys, email/SMS keys — evidence: `docs/runbooks/credential-rotation.md` (DB roles, JWT, Paystack, Resend, Sentry, bucket keys, age key). It has no SMS keys because the app sends no SMS.

## Verify before done
- [ ] Restore drill log with date, backup used, duration, and checks performed (row counts, reconciliation job) (owner: the log table exists with two local drills; add the real offsite drill)
- [ ] Offsite backup file listing and decryption test (owner: decrypt and restore are proven locally by `scripts/ops-job-test.sh`; the real bucket listing and decryption need the owner's key and go)
- [ ] Single-tenant extraction tested on staging (owner: extraction is tested locally against `raseed_test` in `scripts/ops-job-test.sh`; staging needs a restored side database)
