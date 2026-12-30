#!/usr/bin/env bash
# Builds and publishes to both addresses: bingo.christianubaldo.com and ubaldo17.github.io/bingo-play (backup).
set -e
cd "$(dirname "$0")"; npm run build
git add -A; git commit -m "${1:-Update}" || true; git push
T=$(mktemp -d); git clone -q https://github.com/UBALDO17/bingo-play "$T"
git -C "$T" rm -rq --ignore-unmatch . ; cp -r docs/. "$T/"; rm "$T/CNAME"
echo "Copy of the built site from UBALDO17/bingo, for networks that can't find bingo.christianubaldo.com yet." > "$T/README.md"
git -C "$T" config user.email "UBALDO17@users.noreply.github.com"; git -C "$T" add -A
git -C "$T" commit -qm "${1:-Update}" && git -C "$T" push -q || echo "backup already up to date"
