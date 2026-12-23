#!/usr/bin/env sh
# Rebuilds the two publish bodies from the three parts in docs/legal/drafts/ (D-199). Run from the repository root:
#   sh docs/legal/publish/next/build.sh
# Once the version is published its bodies are a record: rename the folder to the version and delete this file.
set -eu
d=docs/legal/drafts
o=docs/legal/publish/next
for lang in en ar; do
  {
    cat "$o/intro.$lang.md"
    for part in terms privacy dpa; do
      printf '\n---\n\n'
      cat "$d/$part.$lang.md"
    done
  } > "$o/terms.$lang.md"
done
