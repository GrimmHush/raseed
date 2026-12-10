# Runbook: roll back a bad release

Railway deploys from the `release` branch (`docs/OPERATIONS.md` section 8). Two things can go wrong:
the code, or the code plus a migration. Decide which first.

1. **Did the release carry a migration?** `git diff --stat <previous release sha> <bad sha> -- apps/api/prisma/migrations`.
2. **Code only.** In Railway, service `api` (and `web` if it changed), **Deployments**, find the previous
   successful deployment, **Redeploy**. Roll `web` and `api` back together when the API contract changed.
   Do NOT move the `release` branch backwards and never force push; the next release moves it forward
   again. The CSP and the Sentry build arguments are part of the web image, so redeploying the old web
   deployment also removes them.
3. **Code plus a migration.** Migrations are forward-only; redeploying old code does not undo them.
   - If the migration is additive (new tables or columns), the old API usually still runs: redeploy it
     and fix forward.
   - If it dropped or renamed anything, or the old API fails to boot against the new schema, restore the
     pre-deploy dump (taken per `docs/OPERATIONS.md` section 2) into a new database with
     `docs/runbooks/restore.md` B, point the API at it, and redeploy the old API.
   - A migration that failed in the pre-deploy: nothing went live. Fix the cause, then in an api shell
     `node_modules/.bin/prisma migrate resolve --rolled-back <migration>` and redeploy.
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
