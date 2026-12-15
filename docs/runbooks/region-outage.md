# Runbook: Railway (or its region) is down for hours

Production is one Railway project in Amsterdam: Postgres, `api`, `web`. A Railway incident is out of our
hands, but the data is not trapped: the offsite backup is in a different provider (D-082).

**Decide first.** Check Railway's status page. If they give a recovery time under the RTO (4 hours, a
proposed default [owner], D-084), wait, tell customers, and watch. Users on phones can keep working: the
PWA queues entries offline and syncs later (`docs/runbooks/stuck-sync.md`). Restore elsewhere only when the
outage will outlast the RTO or the project is lost.

**Restore elsewhere**
1. Pick a target: another Railway region, or any Postgres 16 plus a place to run two Docker images
   (`apps/api/Dockerfile`, `apps/web/Dockerfile`). Create an empty Postgres 16 database and note its
   superuser URL.
2. Fetch and decrypt the newest offsite backup and restore it into that database:
   `docs/runbooks/restore.md` section B (needs the age private key, `out/backup/age-key.txt`, `docs/AGENT-HANDOVER.md` section 1 "Where the secrets live"). The data
   is at most 6 hours old (the RPO, D-084).
3. Deploy `api` and `web` against it following `docs/DEPLOY-RAILWAY.md` (roles come from the restore; set
   the four database URLs, the JWT secrets, `TRUST_PROXY` (3 on Railway; measure it again on any other
   host, section 5 step 4), `PUBLIC_WEB_URL`, `CORS_ORIGINS`, the Paystack and Resend variables). Keep the
   SAME JWT secrets if you want sessions to survive; new ones sign everyone out.
4. Check `/api/health/ready`, sign in as a real owner, open a recent item card.
5. **DNS cutover.** In the DNS host for `raseedstock.com`, point `@` and `www` at the new web service
   (`docs/DEPLOY-RAILWAY.md` section 4 lists the records) and lower the TTL beforehand if you can. Until
   DNS moves, give affected customers the new service's own URL. Update the Paystack webhook URL if the
   domain does not move.
6. Move the monitors: Better Stack monitor URLs follow the domain; the cron services (backup,
   synthetic) must be recreated on the new host with the same variables (`docs/runbooks/monitoring.md`).
7. Write a postmortem: when it started, the RPO actually lost (the newest backup's date against the
   outage start), the RTO actually taken, and what to change.

**Lost access to the Railway account.** The owner and a backup owner both need access with 2FA recovery
codes. The owner has no password manager (`docs/AGENT-HANDOVER.md` section 1), so **[owner]** decides where the codes
are kept (printed and stored offline is enough). The backup person is Mr Eid, who has no account access yet
(`access-review.md`); the account list is in
`docs/runbooks/access-review.md` (checklist 17, owner). Without account access the offsite backup plus
this runbook is the only path.
