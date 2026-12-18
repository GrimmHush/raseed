# Runbook: accessibility and security scans (quarterly), and the yearly security review

Owner: the owner, or the controller of a milestone. Written in M19 (checklist 24 "Full accessibility and security scans
re-run" and "Penetration test or thorough security review", ruling R12, D-185). The first ZAP baseline ran in M14
(`docs/M14-CLOSEOUT.md` "ZAP baseline").

**The rule, always (owner ruling O7): the ZAP scan runs against the local production stack only, `http://web:8080` of
the `raseed-staging-smoke` compose project. Never against raseedstock.com,** nor its Railway domain: an active scan
sends attack payloads, and the free plan's database, rate limits and the tenants' data are not a test target.

## Quarterly (`security-scans`)

Needs Docker on the workstation. Takes about 30 minutes.

1. **Start the local production stack** and leave it up:

   ```bash
   STAGING_KEEP=1 bash scripts/staging-smoke.sh
   ```

   It builds the production images, loads the synthetic pilot and checks the origin (its section 4b runs the same
   indexing checks as CI's `images` job, `scripts/ci/web-image-smoke.sh`). It must pass before the scan means anything.
2. **Run the ZAP baseline** (passive: it spiders and reads responses, it sends no attack) on the compose network.
   Confirm the network name first with `docker network ls` (the compose default is `raseed-staging-smoke_default`):

   ```bash
   mkdir -p out/zap
   MSYS_NO_PATHCONV=1 docker run --rm --network raseed-staging-smoke_default -v "$PWD/out/zap:/zap/wrk" \
     ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://web:8080 -r zap-report.html
   ```

   The report is `out/zap/zap-report.html` (git-ignored). `MSYS_NO_PATHCONV=1` is for Git Bash on Windows.
3. **Stop the stack.** `docker-compose.staging.yml` needs the run's generated secrets just to parse, and they are gone
   with the smoke run's shell, so remove the smoke project's containers, volume and network by name:

   ```bash
   docker ps -aq --filter label=com.docker.compose.project=raseed-staging-smoke | xargs -r docker rm -f
   docker volume rm raseed-staging-smoke_staging-pgdata
   docker network rm raseed-staging-smoke_default
   ```

   These are the smoke project's only (`scripts/staging-smoke.sh` header). Never touch the retired `raseed-staging`
   project or its volume (`docs/AGENT-HANDOVER.md` section 4).
4. **Compare with M14.** Every FAIL is a finding to fix. For each WARN, find its id in the M14 table
   (`docs/M14-CLOSEOUT.md` "ZAP baseline"): 10049 cacheable content (intended), 10063 Permissions-Policy (fixed in
   M14), 10109 modern web application (informational), 90004 Cross-Origin-Embedder-Policy (not adopted). A WARN that is
   not in that table needs a disposition: fix it, or write why not in the scan log.
5. **Accessibility.** CI runs `e2e/a11y.spec.ts` (axe, the main screens in en and ar) on every pull request. Open the
   latest `browser` job of a green `gate` on master's newest pull request and confirm the a11y tests passed. A screen
   added since the last review that the spec does not visit is a gap: add it to the spec.
6. **Dependencies.** `pnpm audit --prod --audit-level high` (CI runs it on every pull request too). Every ignored
   advisory in the root `package.json` `pnpm.auditConfig` still has its reason (D-092).
7. **Write a row** in the scan log below, and a line in `docs/operations-log.md`.

## Yearly (`security-review`)

1. Re-read `docs/THREAT-MODEL.md` against what was built in the year: every realm, role, upload, outbound call,
   background job and secret has its section, and each residual risk still holds or is closed.
2. Re-read `docs/raseed-checklists/10-application-security.md` for lines a change may have reopened.
3. **An external penetration test before general availability** is an owner item (budget and vendor; checklist 10).
   Until then the quarterly ZAP baseline and this review are the agent-side part (R12).
4. Write a row below.

## Scan log

| Date | By | Commit scanned | ZAP FAIL / WARN / PASS | New WARNs and their disposition | a11y (CI run) | `pnpm audit` | Notes |
|---|---|---|---|---|---|---|---|
| M14 close-out (December 2026) | controller (M14) | `1928947` (pre-rewrite SHA, D-163) | 0 / 4 / 64 | none new (the first scan; dispositions in `docs/M14-CLOSEOUT.md`) | CI | exit 0 | the baseline every later scan compares with |
