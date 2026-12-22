#!/usr/bin/env sh
# Rebuilds the two publish bodies from the three parts in docs/legal/drafts/ (D-199). Run from the repository root:
#   sh docs/legal/publish/2026-12-22/build.sh
set -eu
d=docs/legal/drafts
o=docs/legal/publish/2026-12-22
build() {
  lang=$1
  {
    cat "$o/intro.$lang.md"
    printf '\n---\n\n'
    cat "$d/terms.$lang.md"
    printf '\n---\n\n'
    cat "$d/privacy.$lang.md"
    printf '\n---\n\n'
    cat "$d/dpa.$lang.md"
  } > "$o/terms.$lang.md"
}
build en
build ar
