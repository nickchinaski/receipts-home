#!/usr/bin/env bash
# Saves everything needed to bring Receipts back on this or another machine:
#
#   receipt-wrangler.dump        the receipts database
#   receipt-wrangler-roles.sql   its database users
#   receipt-wrangler-files.tar.gz  the receipt photos
#   app-data.sqlite              what the app itself keeps: budget, fixed costs, payments between you,
#                                shop places, product names, pictures (sign-ins are left out)
#   settings.tar.gz              .env (your secrets!), custom/, wrangler/
#
#     ./scripts/backup.sh [folder]
#
# Default folder: ./backups (or BACKUP_DIR). The newest 14 are kept (BACKUP_KEEP).
# A backup holds your secrets and your receipts in the clear: keep it somewhere private.
# To bring one back: ./scripts/restore.sh <backup folder>   (see docs/BACKUP.md)
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need_docker

DEST_ROOT="${1:-${BACKUP_DIR:-$ROOT/backups}}"
KEEP="${BACKUP_KEEP:-14}"
STAMP="$(date +%Y-%m-%d_%H%M)"
DEST="$DEST_ROOT/$STAMP"
umask 077
mkdir -p "$DEST"

running="$(dc ps --status running --format '{{.Service}}')"
for service in db wrangler app; do
  printf '%s\n' "$running" | grep -qx "$service" || die "'$service' is not running, so a full backup can't be made. Start everything:  $DOCKER compose up -d"
done

dc exec -T db pg_dump -U wrangler -d wrangler -Fc > "$DEST/receipt-wrangler.dump"
dc exec -T db pg_dumpall -U wrangler --globals-only > "$DEST/receipt-wrangler-roles.sql"
dc exec -T wrangler tar czf - -C /app/receipt-wrangler-api data > "$DEST/receipt-wrangler-files.tar.gz"

# A consistent copy of the app's file, checked before it is written out, with the sign-ins emptied.
dc exec -T app python -c '
import os, sqlite3, sys, tempfile
folder = tempfile.mkdtemp()
path = os.path.join(folder, "copy.sqlite")
source = sqlite3.connect("/data/app.sqlite")
copy = sqlite3.connect(path)
source.backup(copy)
copy.execute("delete from sessions")
copy.commit()
copy.execute("vacuum")
assert copy.execute("pragma integrity_check").fetchone()[0] == "ok", "damaged copy"
tables = {r[0] for r in copy.execute("select name from sqlite_master where type = \"table\"")}
assert {"names", "marks", "fixed", "settlements", "budgets", "places"} <= tables, "tables missing"
copy.close()
with open(path, "rb") as f:
    sys.stdout.buffer.write(f.read())
os.remove(path)
os.rmdir(folder)
' > "$DEST/app-data.sqlite"

tar czf "$DEST/settings.tar.gz" -C "$ROOT" .env custom wrangler

# Checks: nothing empty, and the database dump must be readable.
for file in receipt-wrangler.dump receipt-wrangler-files.tar.gz app-data.sqlite settings.tar.gz; do
  [ -s "$DEST/$file" ] || die "backup file is empty: $DEST/$file"
done
dc exec -T db pg_restore -l < "$DEST/receipt-wrangler.dump" > /dev/null || die "the database dump can't be read back: $DEST/receipt-wrangler.dump"

# Keep only the newest $KEEP dated folders (never touches anything else in there).
find "$DEST_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??_????' | sort | head -n -"$KEEP" | while read -r old; do
  rm -r -- "$old"
done

say "backup ok: $DEST ($(du -sh "$DEST" | cut -f1))"
