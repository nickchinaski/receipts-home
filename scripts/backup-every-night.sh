#!/usr/bin/env bash
# Makes ./scripts/backup.sh run by itself every night at 04:15 (and after a night the machine was off).
#
#     ./scripts/backup-every-night.sh [folder]     switch it on (default folder: ./backups)
#     ./scripts/backup-every-night.sh --off        switch it off
#
# It uses systemd, which Raspberry Pi OS, Debian and Ubuntu all have. See what it did with:
#     systemctl status receipts-backup.timer        journalctl -u receipts-backup.service -n 20
set -euo pipefail
. "$(dirname "$0")/lib.sh"
command -v systemctl >/dev/null 2>&1 || die "this machine has no systemd. Run ./scripts/backup.sh from your own scheduler (cron) instead."

if [ "${1:-}" = "--off" ]; then
  sudo systemctl disable --now receipts-backup.timer 2>/dev/null || true
  sudo rm -f /etc/systemd/system/receipts-backup.timer /etc/systemd/system/receipts-backup.service
  sudo systemctl daemon-reload
  ok "nightly backup switched off (the backups already made are kept)"
  exit 0
fi

DEST="${1:-$ROOT/backups}"
mkdir -p "$DEST" 2>/dev/null || sudo mkdir -p "$DEST"
DEST="$(cd "$DEST" && pwd)"

sudo tee /etc/systemd/system/receipts-backup.service > /dev/null <<EOF
[Unit]
Description=Backup of Receipts (receipts, photos, app data, settings)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=$ROOT/scripts/backup.sh $DEST
EOF
sudo tee /etc/systemd/system/receipts-backup.timer > /dev/null <<EOF
[Unit]
Description=Nightly backup of Receipts

[Timer]
OnCalendar=*-*-* 04:15:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now receipts-backup.timer > /dev/null 2>&1
ok "a backup will be made every night at 04:15 into $DEST"
say "  The backups are on the same disk as the app. Copy them somewhere else now and then"
say "  (another computer, an encrypted cloud folder): docs/BACKUP.md explains how."
