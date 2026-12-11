# Sourced by backup.sh, restore.sh and backup-restore-drill.sh. Runs the Postgres client tools from the
# postgres:16 image, so the client always matches the server's major version and nothing needs
# installing on the workstation. Never echoes a password: the URL travels in an environment variable
# (docker run -e NAME, no value on the command line), not in argv.
export MSYS_NO_PATHCONV=1 # Git Bash must not rewrite "/..." arguments handed to docker
PG_IMAGE=${PG_IMAGE:-postgres:16}

# pg_url <url>: libpq cannot parse Prisma's ?schema=... parameter, so drop it; and from inside a
# container "localhost" is the container itself, so point it at the host instead.
pg_url() {
  printf '%s' "$1" | sed -E 's/[?&]schema=[^&]*//; s/\?&/?/; s#@(localhost|127\.0\.0\.1)([:/])#@host.docker.internal\2#'
}

# pg_with_db <url> <dbname>: the same server and credentials, another database.
pg_with_db() {
  printf '%s' "$1" | sed -E "s#^(postgres(ql)?://[^/]*/)[^?]*#\1$2#"
}

# pg_db_name <url>
pg_db_name() {
  printf '%s' "$1" | sed -E 's#^postgres(ql)?://[^/]*/([^?]*).*#\2#'
}

# pgrun <url> <shell command>: runs the command in the image with $DATABASE_URL set to the url.
# stdin and stdout pass straight through (a custom-format dump streams in and out that way).
# Any of OWNER_PASSWORD APP_PASSWORD AUTH_PASSWORD PLATFORM_PASSWORD BACKUP_PASSWORD set in the environment are
# passed on, by name only.
pgrun() {
  local url=$1 cmd=$2
  local envargs=(-e DATABASE_URL) v
  for v in OWNER_PASSWORD APP_PASSWORD AUTH_PASSWORD PLATFORM_PASSWORD BACKUP_PASSWORD; do
    if [ -n "${!v:-}" ]; then envargs+=(-e "$v"); fi
  done
  DATABASE_URL=$(pg_url "$url") docker run --rm -i --add-host=host.docker.internal:host-gateway \
    "${envargs[@]}" "$PG_IMAGE" sh -c "$cmd"
}
