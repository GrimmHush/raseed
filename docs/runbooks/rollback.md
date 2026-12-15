# Runbook: roll back a bad release

Railway deploys from the `release` branch (`docs/OPERATIONS.md` section 8). Two things can go wrong:
the code, or the code plus a migration. Decide which first.

1. **Did the release carry a migration?** `git diff --stat <previous release sha> <bad sha> -- apps/api/prisma/migrations`.
2. **Code only.** In Railway, service `api` (and `web` if it changed), **Deployments**, find the previous
   successful deployment, **Redeploy**. Roll `web` and `api` back together when the API contract changed.
   Do NOT move the `release` branch backwards and never force push; the next release moves it forward
   again. The CSP and the Sentry build arguments are part of the web image, so redeploying the old web
   deployment also removes them.
3. **Code plus a migration.** The policy is forward-only (Ruling M16-m): there are no down migrations, and a bad
   migration is fixed by a new one. Redeploying old code does not undo a migration.
   - Read the first line of each migration in the release: `-- Rollback: <how to undo or fix forward>` (every
     migration from `20261215180000` on has it; `scripts/check-migration-headers.mjs` enforces it). It names the
     fix-forward migration, or says the step is restore-only.
   - If the migration is additive (new tables or columns), the old API usually still runs: redeploy it
     and fix forward.
   - If it dropped or renamed anything, or the old API fails to boot against the new schema, restore the
     pre-deploy dump (taken per `docs/OPERATIONS.md` section 2) into a new database with
     `docs/runbooks/restore.md` B, point the API at it, and redeploy the old API. Anything written after the
     dump is lost, so decide quickly and tell the owner.
   - **A migration that failed in the pre-deploy: the new code did not go live, but the database may be
     partly migrated.** `prisma migrate deploy` applies a release's migrations one at a time, each in its own
     transaction. If the third of four fails, the first two stay applied and the OLD API keeps running on that
     schema. Look at `_prisma_migrations` (`finished_at` is empty for the failed one) to see where it stopped.
     Fix the cause, then in an api shell `node_modules/.bin/prisma migrate resolve --rolled-back <migration>` and
     redeploy. The failed migration's own transaction rolled back, so it left nothing behind.

**Writing a migration so that this is safe (expand/contract).** Every migration must leave the PREVIOUS release's API
working, because a partial batch or a code-only rollback runs exactly that combination.
- **ADDITIVE or EXPAND** (new table, new nullable or defaulted column, new index): old code ignores it. Ship it with
  the code that uses it.
- **CONTRACT** (drop, rename, SET NOT NULL, a type change, a backfill that rewrites rows): ship it at least one
  release AFTER the code stopped using the old shape (the P-e pattern for the `plans` price columns). It is
  restore-only: its `-- Rollback:` line says so, and the release takes the pre-deploy dump first and records the
  dump's file name in the release notes.
- A CI job that upgrades a data-bearing database from the previous release is deferred (Ruling M16-m). CI applies
  migrations only to an empty database, so a backfill or a NOT NULL that fails on real rows is caught only by the
  pre-deploy step above: for a CONTRACT or backfill migration, rehearse it on a restored copy of the newest backup
  (`docs/runbooks/restore.md` B) before the release.
4. **Check.** `curl -s https://raseedstock.com/api/health/ready`, sign in, the Better Stack monitors green,
   no new issue in Sentry for the old release.
5. **Tell the owner** what failed and which deployment is live. Open an issue for the fix.

CSP specific: if the browser console shows `Content-Security-Policy` violations after a release (a
blocked feature), redeploy the previous `web` deployment, then fix `apps/web/security-headers.ts` and add
the path to the browser suite before releasing again (D-081).

**A web rollback is not instant for installed PWAs.** The service worker uses `registerType: 'prompt'`
(D-047): a client that already runs the bad version keeps its cached shell until the user accepts the
update. The redeployed old version arrives as a "New version available" banner, and nothing changes until
the user presses **Reload** on it (a plain browser refresh does not swap the service worker). Tell affected
users to press Reload on that banner. This holds for the CSP too: the shell (`index.html`) is served from
the precache, so the rolled-back policy and code reach an installed client only after that Reload.
