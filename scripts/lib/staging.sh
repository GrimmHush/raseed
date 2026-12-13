# Sourced by staging-smoke.sh, staging-up.sh and staging-down.sh: the helpers they share. The caller
# sets COMPOSE (an array: docker compose -f docker-compose.staging.yml -p <project>) before calling the
# staging_* functions. Nothing here prints a password or a secret.

step() { printf '\n==> %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "  ok  $*"; }
warn() { printf '\n!!!! WARNING: %s\n' "$*" >&2; }

# secret <bytes> <hex|base64>: random bytes, encoded.
secret() { node -e "process.stdout.write(require('node:crypto').randomBytes(Number(process.argv[1])).toString(process.argv[2]))" "$1" "$2"; }
# json <file> <js expression over `j`>: prints the value (a string as-is, anything else as JSON).
json() { node -e "const j=JSON.parse(require('node:fs').readFileSync(process.argv[1],'utf8'));const v=(${2});process.stdout.write(typeof v==='string'?v:JSON.stringify(v))" "$1"; }
# header <file> <name>: one response header's value from a `curl -D` dump, lowercase name.
header() { tr -d '\r' <"$1" | awk -v n="$2" 'BEGIN{IGNORECASE=1} tolower($0) ~ "^"n":" {sub(/^[^:]*:[ ]*/,""); v=$0} END{print v}'; }

# staging_generate_db_secrets: the Postgres superuser, the four role passwords and the three JWT
# secrets, exported as the STAGING_* variables docker-compose.staging.yml reads. Hex inside a
# connection URL; base64 for the JWT secrets.
staging_generate_db_secrets() {
  export STAGING_PG_PASSWORD; STAGING_PG_PASSWORD=$(secret 24 hex)
  export STAGING_OWNER_PASSWORD; STAGING_OWNER_PASSWORD=$(secret 24 hex)
  export STAGING_APP_PASSWORD; STAGING_APP_PASSWORD=$(secret 24 hex)
  export STAGING_AUTH_PASSWORD; STAGING_AUTH_PASSWORD=$(secret 24 hex)
  export STAGING_PLATFORM_PASSWORD; STAGING_PLATFORM_PASSWORD=$(secret 24 hex)
  export STAGING_JWT_ACCESS_SECRET; STAGING_JWT_ACCESS_SECRET=$(secret 48 base64)
  export STAGING_JWT_REFRESH_SECRET; STAGING_JWT_REFRESH_SECRET=$(secret 48 base64)
  export STAGING_PLATFORM_JWT_SECRET; STAGING_PLATFORM_JWT_SECRET=$(secret 48 base64)
  export STAGING_PLATFORM_MFA_KEY; STAGING_PLATFORM_MFA_KEY=$(secret 32 base64)
  export STAGING_TENANT_MFA_KEY; STAGING_TENANT_MFA_KEY=$(secret 32 base64)
}

# staging_provision: docker/provision-roles.sql in the project's Postgres, passwords as psql
# variables (idempotent: a rerun only resets the passwords to the same values).
staging_provision() {
  "${COMPOSE[@]}" exec -T postgres psql -U postgres -d raseed -v ON_ERROR_STOP=1 -q \
    -v owner_password="$STAGING_OWNER_PASSWORD" -v app_password="$STAGING_APP_PASSWORD" \
    -v auth_password="$STAGING_AUTH_PASSWORD" -v platform_password="$STAGING_PLATFORM_PASSWORD" \
    <docker/provision-roles.sql
}

# staging_release: migrations and the plan seed in a one-off API container (Railway's pre-deploy
# command). Idempotent.
staging_release() {
  "${COMPOSE[@]}" run --rm --no-deps api npm run --silent db:release
}

# staging_psql <sql>: one value from the project's database, as the superuser.
staging_psql() {
  "${COMPOSE[@]}" exec -T postgres psql -U postgres -d raseed -tAc "$1"
}
