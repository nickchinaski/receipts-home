#!/usr/bin/env bash
# Asks who you are, who else is in the household and for your Gemini key, and sets Receipt Wrangler up.
# Safe to run again: to add a second person later, or to add or replace the Gemini key.
#
#     ./scripts/setup.sh
#
# The questions themselves are in app/tools/setup.py.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_docker
[ -f .env ] || die "there is no .env yet. Run ./install.sh first."

# Answers given as variables (for --unattended) are handed on by name, so they never show in a process list.
names="RECEIPTS_NAME RECEIPTS_USERNAME RECEIPTS_PASSWORD RECEIPTS_PARTNER_NAME RECEIPTS_PARTNER_USERNAME RECEIPTS_PARTNER_PASSWORD GEMINI_API_KEY"
pass=()
for name in $names; do
  [ -z "${!name:-}" ] || pass+=(-e "$name")
done
export GEMINI_MODEL="$(env_get GEMINI_MODEL)"
pass+=(-e GEMINI_MODEL)

tty=()
[ -t 0 ] || tty=(-T)

if [ "$DOCKER" = "sudo docker" ]; then
  run=(sudo --preserve-env="${names// /,},GEMINI_MODEL" docker compose)
else
  run=(docker compose)
fi
"${run[@]}" --progress quiet run --rm --no-deps ${tty[@]+"${tty[@]}"} "${pass[@]}" -v "$ROOT/wrangler:/wrangler:ro" app python -m tools.setup "$@"
