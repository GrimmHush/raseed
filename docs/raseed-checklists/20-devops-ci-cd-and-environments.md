# 20 DevOps, CI/CD, and Environments

## Environments
- [ ] Local (Docker Compose Postgres + Redis if used), staging, production
- [ ] Staging mirrors production config and Railway services
- [ ] Staging seeded with demo and pilot-like tenants; never real customer data unless anonymized
- [ ] PR preview environments on Railway if affordable; otherwise staging deploy on merge to `develop`/`main`
- [ ] Production access limited; changes only through CI

## CI pipeline (GitHub Actions)
- [ ] Install with frozen lockfile and cache
- [ ] Typecheck, lint, unit tests, API e2e against a Postgres service container, build
- [ ] Playwright E2E against the built app
- [ ] Bundle size and Lighthouse budgets (web)
- [x] `pnpm audit` and secret scanning
  - M11 evidence (`1c64f61`, `d3cce83`, `4234597`, D-092): the `check` job in `ci.yml` runs `pnpm audit --prod --audit-level high`, and `.github/workflows/secrets.yml` runs gitleaks on every PR. Both pass locally (gitleaks re-run over the full history after the last M11 fixture); their first real CI run is the M11 PR's, and this tick stands once it is green.
- [ ] Migration check: migrations apply cleanly to a copy of the latest schema
- [ ] Required checks enforced on `main` via branch protection

## Deployment
- [ ] Deploy on merge to `main` after CI passes
- [ ] Database migrations run as a separate release step before the new app version takes traffic
- [ ] Expand-and-contract migrations: additive first, backfill, switch code, remove old columns in a later release
- [ ] No long-locking migrations on large tables (concurrent index creation, batched backfills)
- [ ] Health-checked deploys; failed health checks keep the old version
- [ ] Rollback procedure documented and tested (app rollback plus migration compatibility)
- [ ] Web assets with hashed filenames; service worker update flow tested on each release

## Releases
- [ ] Semantic version or date-based release tags
- [ ] Release notes generated from conventional commits
- [ ] Feature flags for risky features, controllable per tenant (useful for pilot-only features)
- [ ] Maintenance window policy and customer notice for any downtime **[owner]**

## Infrastructure
- [ ] Railway services: API, web (or static hosting/CDN for the PWA), Postgres, Redis/queue, worker for jobs and PDF rendering (Chromium needs memory; separate service)
- [ ] Resource limits and autoscaling settings reviewed
- [ ] Custom domains: `app.<domain>`, `api.<domain>`, marketing at root **[owner: Q7 domain]**
- [ ] DNS, TLS, and email authentication (SPF, DKIM, DMARC) for transactional email
- [ ] Hosting confirmed on Railway for shipping (owner, 2026-12-10; Cloudflare Workers/Neon/Oracle alternative considered and rejected); transactional email through Resend *(added 2026-12-10, partner feedback)*
  - M8 evidence: Railway confirmed by the owner (2026-12-10). The Resend provider is built (D-075). ~~Still open: email is unset on staging and Railway until a domain is verified.~~ Out of date (M18, D-175): `EMAIL_PROVIDER=resend` has been set on Railway since 2026-12-10, sending from the verified root domain `raseedstock.com` since 2026-12-12 (`docs/DEPLOY-RAILWAY.md` §3); there is no staging.
- [ ] Infrastructure and env var inventory documented

## Cost
- [ ] Monthly infrastructure cost tracked against number of tenants
- [ ] Alerts on usage spikes

## Verify before done
- [ ] CI run link with every job green
- [ ] Rollback performed once on staging; time recorded
- [ ] Migration dry run on a production-size copy; duration and locks recorded
- [ ] Environment and service inventory committed
