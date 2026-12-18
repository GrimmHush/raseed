# syntax=docker/dockerfile:1
# The Raseed API, production image (M7). Build from the REPO ROOT:
#   docker build -f apps/api/Dockerfile -t raseed-api .
# Runs as `node`, NODE_ENV=production, listens on $PORT (default 3000). No secret is baked in: every
# variable in docs/DEPLOY-RAILWAY.md comes from the platform at run time.
#
# Also carries the command-line tools a deployment needs, run with plain node (no tsx, no dotenv-cli):
#   npm run db:release                              migrations in a UTC session + plan seed (Railway's pre-deploy command)
#   node dist/scripts/create-platform-admin.js ...  the first platform admin (PLATFORM_ADMIN_PASSWORD in env)
#   node dist/scripts/reset-platform-mfa.js --email ...  a platform admin's lost authenticator (docs/runbooks/platform-mfa.md)
#   node dist/scripts/reset-tenant-mfa.js --company ... --email|--phone ...  a tenant user's lost authenticator (same runbook, M14)
#   node dist/scripts/tenant-correct-email.js --company ... --user ... --email|--phone ... [--execute]  a sole manager's sign-in contact (docs/runbooks/privacy-requests.md)
#   node dist/scripts/billing-refund.js --company ... [--payment <id>] --reason <reason> [--amount-kes <n> --note <why>] [--override-note <why>] --end-access now|month-end|period-end|none [--execute --expect-kes <n> [--paystack-ref <ref>]]  record one refund of one payment (docs/runbooks/refunds.md)
#   node dist/scripts/billing-override.js --company ... (--trial-ends <instant> | --trial-days N | [--plan <id>] [--period-ends <instant>]) --reason "..." [--execute]  extend a trial, set a plan or a period end (docs/runbooks/subscription-override.md)
#   node dist/scripts/platform-admin.js list|deactivate|reactivate [--email ...]  platform admin maintenance (same runbook)
#   node dist/scripts/tenant-delete.js --help      tenant deletion under the retention rules (docs/runbooks/tenant-deletion.md)
#   node dist/scripts/privacy-user-export.js <email|userId> > export.json   one person's data (docs/runbooks/privacy-requests.md)
#   node dist/scripts/privacy-anonymise-user.js <userId> [--execute]      erasure as anonymisation (same runbook)
#   node dist/scripts/valuation-recompute.js --company <id> [--item <id>] [--execute]   recompute item balances from the ledger (docs/runbooks/replay-failure.md)
#   node dist/scripts/set-plan-price.js list|set ...  the plan price list (docs/runbooks/plan-prices.md)
#   node dist/scripts/legal-publish.js --version ... --effective-at ... [--execute]  publish a Terms version (docs/runbooks/legal-publish.md)
#   node dist/scripts/load-pilot.js --help          load pilot:migrate's output through a running deployment

ARG NODE_IMAGE=node:24.17-bookworm-slim

# ---- base: Node, pnpm 9.12 and OpenSSL (Prisma's engines detect and link it) ----
FROM ${NODE_IMAGE} AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate

# ---- build: install, build shared + api + the scripts, then deploy the api's production closure ----
FROM base AS build
WORKDIR /repo
# Manifests first, so the install layer is cached until a dependency changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter "@raseed/api..."

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
# `build` = shared, then nest build (dist/main.js); `build:scripts` after it, since nest build empties dist/.
RUN cd apps/api && node_modules/.bin/prisma generate --schema prisma/schema.prisma && cd /repo \
 && pnpm --filter @raseed/api build && pnpm --filter @raseed/api build:scripts

# The api and its production dependencies only (prisma is one: the release command needs its CLI).
RUN pnpm --filter @raseed/api deploy --prod /app
WORKDIR /app
# `pnpm deploy` copies what a publish would; git-ignored build output may not be part of that, so the
# build output is copied explicitly and every file the image runs is asserted below.
RUN rm -rf dist && cp -r /repo/apps/api/dist dist \
 && rm -rf node_modules/@raseed/shared/dist && cp -r /repo/packages/shared/dist node_modules/@raseed/shared/dist \
 && node_modules/.bin/prisma generate --schema prisma/schema.prisma \
 && test -f dist/main.js \
 && test -f dist/scripts/migrate-release.js \
 && test -f dist/scripts/create-platform-admin.js \
 && test -f dist/scripts/reset-platform-mfa.js \
 && test -f dist/scripts/reset-tenant-mfa.js \
 && test -f dist/scripts/tenant-correct-email.js \
 && test -f dist/scripts/billing-refund.js \
 && test -f dist/scripts/billing-override.js \
 && test -f dist/scripts/platform-admin.js \
 && test -f dist/scripts/tenant-delete.js \
 && test -f dist/scripts/privacy-user-export.js \
 && test -f dist/scripts/privacy-anonymise-user.js \
 && test -f dist/scripts/valuation-recompute.js \
 && test -f dist/scripts/set-plan-price.js \
 && test -f dist/scripts/legal-publish.js \
 && test -f dist/scripts/load-pilot.js \
 && test -f dist/prisma/seed.js \
 && test -f node_modules/@raseed/shared/dist/index.js \
 && node -e "if (!require('@prisma/client').Prisma.ModelName.AuditLog) process.exit(1)" \
 && test -d prisma/migrations \
 && ls dist/reports/pdf/fonts >/dev/null

# ---- runtime ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Chromium for the PDFs (D-033) and its system libraries, as root, before the app is copied so the layer
# stays cached. The playwright-core version is the one pinned in apps/api/package.json; a browser build
# from another version would not launch. Headless only: browser-pool.ts launches `headless: true`, which
# runs chromium-headless-shell. fonts-noto-core covers Arabic for any text outside the bundled fonts.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates fonts-noto-core \
 && npx -y playwright-core@1.66.0 install --with-deps --only-shell chromium \
 && chmod -R a+rX /ms-playwright \
 && rm -rf /var/lib/apt/lists/* /root/.npm /tmp/*

WORKDIR /app
# Owned by root and read-only to the app user: the process cannot rewrite its own code.
COPY --from=build /app /app

USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
