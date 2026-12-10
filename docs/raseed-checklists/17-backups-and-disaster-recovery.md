# 17 Backups and Disaster Recovery

## Targets
- [ ] **[owner]** RPO (maximum acceptable data loss) defined, e.g. 1 hour
- [ ] **[owner]** RTO (maximum acceptable downtime) defined, e.g. 4 hours

## Backups [v1]
- [ ] Automated daily Postgres backups on Railway confirmed enabled and retained per policy
- [ ] Point-in-time recovery (WAL archiving) enabled if the plan supports it, or more frequent logical backups to meet RPO
- [ ] Independent offsite backup: nightly `pg_dump` to separate object storage (different provider/account), encrypted
- [ ] Backup retention: e.g. 7 daily, 4 weekly, 12 monthly **[owner]**
- [ ] Uploaded files and import originals backed up too
- [ ] Backup success and size monitored; failure alerts

## Restore [v1]
- [ ] Documented restore procedure in `docs/runbooks/restore.md`, step by step
- [ ] Restore drill performed before pilot and then quarterly; time taken recorded against RTO
- [ ] Single-tenant restore procedure (restore a backup to a side database, extract one company's data, merge) documented, since one customer may need recovery without affecting others

## Disaster scenarios
- [ ] Accidental mass void or bad import in one tenant: recover via ledger (voids are reversible) or import reversal
- [ ] Bad migration: tested rollback or forward-fix plan for every migration
- [ ] Railway region outage: documented plan to restore offsite backup to another provider, with DNS cutover
- [ ] Lost access to Railway account: owner and backup owner, 2FA recovery codes stored safely
- [ ] Leaked credentials: rotation runbook for DB, JWT keys, payment keys, email/SMS keys

## Verify before done
- [ ] Restore drill log with date, backup used, duration, and checks performed (row counts, reconciliation job)
- [ ] Offsite backup file listing and decryption test
- [ ] Single-tenant extraction tested on staging
