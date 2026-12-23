# syntax=docker/dockerfile:1
# The Raseed web PWA, production image (M7). Build from the REPO ROOT:
#   docker build -f apps/web/Dockerfile -t raseed-web .
# Caddy serves the static build and reverse-proxies /api/* to the API (D-006: the app always calls /api
# on its own origin). Run-time settings: PORT (default 8080) and API_UPSTREAM (host:port of the API,
# e.g. api.railway.internal:3000 on Railway's private network). Runs as a non-root user.

ARG NODE_IMAGE=node:24.17-bookworm-slim

# ---- build ----
FROM ${NODE_IMAGE} AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter "@raseed/web..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# Error tracking (M9). All optional: with VITE_SENTRY_DSN empty the build contains no Sentry code, and
# without SENTRY_AUTH_TOKEN no source map is built or uploaded. Build stage only, never the runtime stage.
# NOTE: SENTRY_AUTH_TOKEN stays in this stage's layers and build cache, not in the runtime image.
# Never name SENTRY_AUTH_TOKEN on the RUN line below: the build log prints that line with its values
# expanded, which leaked the token once. A declared ARG is already in the RUN environment.
ARG VITE_SENTRY_DSN=""
ARG VITE_SENTRY_ENVIRONMENT=""
ARG RAILWAY_GIT_COMMIT_SHA=""
ARG SENTRY_AUTH_TOKEN=""
ARG SENTRY_ORG=""
ARG SENTRY_PROJECT=""
# Support channels (M18 Task 10, D-167): optional and public, baked into the bundle. Empty or malformed means the
# dialog shows info@raseedstock.com and no WhatsApp (src/support/supportConfig.ts). WhatsApp is E.164 digits.
ARG VITE_SUPPORT_EMAIL=""
ARG VITE_SUPPORT_WHATSAPP=""
# The status page link in the landing footer (R15, D-179): an https URL, hidden until set.
ARG VITE_STATUS_URL=""
# typecheck + vite build + the service-worker and no-source-map checks (scripts/check-*.mjs)
RUN VITE_SENTRY_DSN="$VITE_SENTRY_DSN" VITE_SENTRY_ENVIRONMENT="$VITE_SENTRY_ENVIRONMENT" \
    VITE_RELEASE="$RAILWAY_GIT_COMMIT_SHA" \
    VITE_SUPPORT_EMAIL="$VITE_SUPPORT_EMAIL" VITE_SUPPORT_WHATSAPP="$VITE_SUPPORT_WHATSAPP" \
    VITE_STATUS_URL="$VITE_STATUS_URL" \
    SENTRY_ORG="$SENTRY_ORG" SENTRY_PROJECT="$SENTRY_PROJECT" \
    pnpm --filter @raseed/web build && test -f apps/web/dist/index.html && test -f apps/web/dist/pay.html && test -f apps/web/dist/pay-home.html && test -f apps/web/dist/sw.js

# ---- runtime ----
# An exact Caddy release (M14, audit-10 item 35): the version `caddy:2-alpine` resolved to on 2026-12-14
# (same image digest). Dependabot's docker ecosystem proposes the next one (.github/dependabot.yml).
FROM caddy:2.11.9-alpine AS runtime
ENV PORT=8080 \
    XDG_CONFIG_HOME=/config \
    XDG_DATA_HOME=/data
RUN addgroup -S web && adduser -S -G web -H -h /data web \
 && mkdir -p /config /data && chown -R web:web /config /data
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist /srv
RUN caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
USER web
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/" || exit 1
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
