# The ops image: the two Railway cron services (M9 Task 6).
#   /ops/backup.sh     pg_dump of production every 6 hours, age-encrypted, copied offsite with rclone
#   /ops/synthetic.sh  every 15 minutes: readiness, a real login and the dashboard, as a test user
# Railway builds it from the repo root (docker/ops/railway.*.json); locally:
#   docker build -f docker/ops/Dockerfile -t raseed-ops .
#
# postgres:16-alpine for pg_dump 16, which must not be older than the server (Railway runs Postgres 16).
# The base is pinned to a patch release and an Alpine branch; the packages to a minor version with apk's
# "~" (an exact "=x.y.z-rN" pin breaks the build as soon as Alpine ships the next revision and drops
# the old one from the branch). curl is pinned to its major only: Alpine ships curl security fixes as new minor
# versions within a branch (8.23 was replaced by 8.24 in alpine3.25), which a "~8.23" pin cannot install.
FROM postgres:16.16-alpine3.25

RUN apk add --no-cache age~1.4 rclone~1.76 curl~8 jq~1.8 \
 && adduser -D -H -u 10001 -s /sbin/nologin ops

COPY --chmod=0755 docker/ops/backup.sh docker/ops/synthetic.sh /ops/

# Not the Postgres server entrypoint: these containers never start a server.
ENTRYPOINT []
USER ops
WORKDIR /tmp
# rclone takes its remote from RCLONE_CONFIG_OFFSITE_* alone; an empty RCLONE_CONFIG means no config file.
ENV HOME=/tmp RCLONE_CONFIG=""
CMD ["/ops/backup.sh"]
