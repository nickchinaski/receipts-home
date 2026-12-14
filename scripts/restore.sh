#!/usr/bin/env bash
# Brings a backup back: receipts, photos and the app's own data are REPLACED by what the backup holds.
#
#     ./scripts/restore.sh backups/2026-01-31_0415
#
# On a new machine, first: copy this project there, take .env out of the backup
#     tar xzf <backup folder>/settings.tar.gz .env custom wrangler
# then run ./install.sh --no-setup, and only then this script. The .env must be the original one:
# its ENCRYPTION_KEY is what unlocks your stored Gemini key.
# Everyone signs in again afterwards.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_docker

SRC="${1:-}"
[ -n "$SRC" ] && [ -d "$SRC" ] || die "say which backup:  ./scripts/restore.sh backups/<date_time>"
SRC="$(cd "$SRC" && pwd)"
for file in receipt-wrangler.dump receipt-wrangler-files.tar.gz app-data.sqlite; do
  [ -s "$SRC/$file" ] || die "that folder is not a complete backup ($file is missing)."
done
[ -f .env ] || die "there is no .env here. Take it out of the backup first (see the top of this script)."

say "This replaces the receipts, photos and app data on this machine with the backup from:"
say "    $SRC"
if [ "${RESTORE_YES:-}" != "RESTORE" ]; then
  read -r -p "Type RESTORE to go ahead: " answer
  [ "$answer" = "RESTORE" ] || die "nothing was changed."
fi

dc up -d db redis > /dev/null
dc stop app wrangler > /dev/null 2>&1 || true

step "Database"
dc exec -T db pg_restore -U wrangler -d wrangler --clean --if-exists --no-owner < "$SRC/receipt-wrangler.dump"
{ printf '\\set pw %s\n' "$(env_get APP_DB_PASS)"; cat scripts/app-db-role.sql; } | db_sql > /dev/null
ok "receipts are back"

step "Photos"
mkdir -p data/wrangler/data 2>/dev/null || sudo mkdir -p data/wrangler/data
$DOCKER run --rm -i -v "$ROOT/data/wrangler/data:/dst" postgres:17-alpine \
  sh -c 'find /dst -mindepth 1 -delete && tar xzf - -C /dst --strip-components=1' < "$SRC/receipt-wrangler-files.tar.gz"
ok "photos are back"

step "The app's own data"
mkdir -p data/app 2>/dev/null || sudo mkdir -p data/app
$DOCKER run --rm -i -v "$ROOT/data/app:/data" postgres:17-alpine \
  sh -c 'rm -f /data/app.sqlite-wal /data/app.sqlite-shm && cat > /data/app.sqlite && chown 10001:10001 /data /data/app.sqlite && chmod 600 /data/app.sqlite' < "$SRC/app-data.sqlite"
ok "budget, fixed costs, payments, places and names are back"

dc up -d > /dev/null
wait_code "$(app_url)/api/me" "401" 180 || warn "the app has not answered yet; check with ./scripts/doctor.sh"
say ""
say "Restored. Everyone signs in again."
