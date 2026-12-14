#!/usr/bin/env bash
# Updates Receipts: makes a backup, fetches the newest version of this project and of Receipt Wrangler,
# rebuilds the app and restarts. Your data and your .env are not touched.
#
#     ./scripts/update.sh
#     ./scripts/update.sh --no-backup
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_docker
[ -f .env ] || die "there is no .env yet. Run ./install.sh first."

if [ "${1:-}" != "--no-backup" ]; then
  step "Backup first"
  ./scripts/backup.sh
fi

step "Newest version of this project"
if [ -d .git ] && command -v git >/dev/null 2>&1; then
  git pull --ff-only || die "git could not update (did you change files here?). Sort that out, then run this again."
else
  warn "this folder is not a git checkout, so the project files stay as they are. Download the new version by hand."
fi

step "Newest Receipt Wrangler, rebuilding the app"
dc pull --quiet db redis wrangler
dc build --quiet app
dc up -d
wait_code "$(wrangler_url)/api/featureConfig" "200" 300 || warn "Receipt Wrangler has not answered yet."
{ printf '\\set pw %s\n' "$(env_get APP_DB_PASS)"; cat scripts/app-db-role.sql; } | db_sql > /dev/null || warn "could not refresh the app's database user."
wait_code "$(app_url)/api/me" "401" 120 || warn "the app has not answered yet."

./scripts/doctor.sh || true
